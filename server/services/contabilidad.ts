import { and, asc, eq, gte, inArray, lt, lte, sql } from 'drizzle-orm';
import type { Db } from '../db/index.ts';
import { asientoLineas, asientos, configuracionContable, cuentas, usuarios } from '../db/schema.ts';
import { registrarAuditoria } from './auditoria.ts';
import { ErrorNegocio } from './errores.ts';
import {
  CUENTAS_INTEGRACION,
  CUENTAS_POR_CENTRALIZACION,
  DATOS_CUENTA_INTEGRACION,
  NOMBRE_CENTRALIZACION,
  TIPOS_CENTRALIZACION,
  compararCodigos,
  esCuentaDeResultado,
  limitesPeriodo,
  nombrePeriodo,
  problemaDelAsiento,
  totalesAsiento,
  type AsientoNuevo,
  type ConfiguracionContable,
  type CuentaIntegracion,
  type OrigenAsiento,
  type SumasCuenta,
  type TipoCentralizacion,
} from '../../shared/contabilidad.ts';

type Tx = Parameters<Parameters<Db['transaction']>[0]>[0];
type Conexion = Db | Tx;

/** Un cambio del libro diario a la vez por empresa, para que los números no se repitan ni salten. */
async function bloquearContabilidad(tx: Tx, empresaId: number): Promise<void> {
  await tx.execute(sql`select pg_advisory_xact_lock(3004, ${empresaId})`);
}

function anioDe(fecha: string): number {
  return Number(fecha.slice(0, 4));
}

interface CuentaUsada {
  id: number;
  codigo: string;
  nombre: string;
  imputable: boolean;
  activa: boolean;
}

/**
 * Revisa que las cuentas existan en la empresa y reciban movimientos. Una cuenta desactivada
 * no recibe asientos nuevos, pero un asiento que ya la usaba se puede editar sin cambiarla.
 */
async function validarCuentas(
  db: Conexion,
  empresaId: number,
  ids: number[],
  permitidasInactivas: Set<number> = new Set(),
): Promise<Map<number, CuentaUsada>> {
  const unicos = [...new Set(ids)];
  const filas = unicos.length
    ? await db
        .select({ id: cuentas.id, codigo: cuentas.codigo, nombre: cuentas.nombre, imputable: cuentas.imputable, activa: cuentas.activa })
        .from(cuentas)
        .where(and(eq(cuentas.empresaId, empresaId), inArray(cuentas.id, unicos)))
    : [];
  const mapa = new Map(filas.map((c) => [c.id, c]));
  for (const id of unicos) {
    const c = mapa.get(id);
    if (!c) throw new ErrorNegocio('Una de las cuentas no existe en el plan de cuentas', 400, 'lineas');
    if (!c.imputable) {
      throw new ErrorNegocio(`La cuenta ${c.codigo} ${c.nombre} es de grupo y no recibe movimientos`, 400, 'lineas');
    }
    if (!c.activa && !permitidasInactivas.has(id)) {
      throw new ErrorNegocio(`La cuenta ${c.codigo} ${c.nombre} está desactivada`, 400, 'lineas');
    }
  }
  return mapa;
}

async function siguienteNumero(tx: Tx, empresaId: number, anio: number): Promise<number> {
  const [fila] = await tx
    .select({ max: sql<number>`coalesce(max(${asientos.numero}), 0)`.mapWith(Number) })
    .from(asientos)
    .where(and(eq(asientos.empresaId, empresaId), eq(asientos.anio, anio)));
  return (fila?.max ?? 0) + 1;
}

async function insertarLineas(tx: Tx, empresaId: number, asientoId: number, lineas: AsientoNuevo['lineas']) {
  await tx.insert(asientoLineas).values(
    lineas.map((l, i) => ({
      asientoId,
      empresaId,
      orden: i + 1,
      cuentaId: l.cuentaId,
      debe: l.debe,
      haber: l.haber,
      detalle: l.detalle ?? null,
    })),
  );
}

interface Autor {
  empresaId: number;
  usuarioId?: number;
}

/** Guarda un asiento dentro de una transacción que ya tomó el bloqueo de contabilidad. */
async function insertarAsiento(
  tx: Tx,
  autor: Autor,
  datos: AsientoNuevo,
  origen: OrigenAsiento,
  centralizacion: string | null = null,
): Promise<{ id: number; numero: number }> {
  const problema = problemaDelAsiento(datos.lineas);
  if (problema) throw new ErrorNegocio(problema, 400, 'lineas');
  const anio = anioDe(datos.fecha);
  const numero = await siguienteNumero(tx, autor.empresaId, anio);
  const [asiento] = await tx
    .insert(asientos)
    .values({
      empresaId: autor.empresaId,
      anio,
      numero,
      fecha: datos.fecha,
      glosa: datos.glosa,
      origen,
      centralizacion,
      creadoPor: autor.usuarioId ?? null,
    })
    .returning({ id: asientos.id });
  await insertarLineas(tx, autor.empresaId, asiento!.id, datos.lineas);
  return { id: asiento!.id, numero };
}

export async function crearAsiento(db: Db, autor: Autor, datos: AsientoNuevo, origen: OrigenAsiento = 'manual') {
  return db.transaction(async (tx) => {
    await bloquearContabilidad(tx, autor.empresaId);
    await validarCuentas(tx, autor.empresaId, datos.lineas.map((l) => l.cuentaId));
    const creado = await insertarAsiento(tx, autor, datos, origen);
    const { debe } = totalesAsiento(datos.lineas);
    await registrarAuditoria(
      {
        empresaId: autor.empresaId,
        usuarioId: autor.usuarioId,
        accion: 'crear',
        entidad: 'asiento',
        entidadId: creado.id,
        detalle: { numero: creado.numero, fecha: datos.fecha, total: debe },
      },
      tx,
    );
    return creado;
  });
}

/**
 * Guarda varios asientos de una vez (importación desde Excel), todo o nada.
 * Cada uno recibe el número que le toca en su año.
 */
export async function crearAsientosImportados(db: Db, autor: Autor, lista: AsientoNuevo[], archivo: string) {
  return db.transaction(async (tx) => {
    await bloquearContabilidad(tx, autor.empresaId);
    await validarCuentas(
      tx,
      autor.empresaId,
      lista.flatMap((a) => a.lineas.map((l) => l.cuentaId)),
    );
    const ordenados = [...lista].sort((a, b) => a.fecha.localeCompare(b.fecha));
    const numeros: number[] = [];
    for (const datos of ordenados) numeros.push((await insertarAsiento(tx, autor, datos, 'excel')).numero);
    await registrarAuditoria(
      {
        empresaId: autor.empresaId,
        usuarioId: autor.usuarioId,
        accion: 'importar',
        entidad: 'asiento',
        detalle: { archivo, asientos: lista.length },
      },
      tx,
    );
    return numeros;
  });
}

async function asientoParaCambiar(tx: Tx, empresaId: number, id: number) {
  const [actual] = await tx
    .select()
    .from(asientos)
    .where(and(eq(asientos.id, id), eq(asientos.empresaId, empresaId)))
    .for('update');
  if (!actual) throw new ErrorNegocio('Asiento no encontrado', 404);
  if (actual.estado === 'anulado') throw new ErrorNegocio('El asiento está anulado', 409);
  return actual;
}

/**
 * Corrige un asiento manual o importado. Conserva su número, así que no puede cambiar de año.
 * Los de centralización no se editan: se corrige el documento de origen y se vuelve a centralizar.
 */
export async function editarAsiento(db: Db, autor: Autor, id: number, datos: AsientoNuevo) {
  return db.transaction(async (tx) => {
    await bloquearContabilidad(tx, autor.empresaId);
    const actual = await asientoParaCambiar(tx, autor.empresaId, id);
    if (actual.origen === 'centralizacion') {
      throw new ErrorNegocio(
        'Este asiento viene de la centralización. Corrige el documento de origen y vuelve a centralizar el mes.',
        409,
      );
    }
    if (anioDe(datos.fecha) !== actual.anio) {
      throw new ErrorNegocio(
        `El asiento es del año ${actual.anio}. Para pasarlo a otro año, anúlalo y créalo de nuevo.`,
        400,
        'fecha',
      );
    }
    const anteriores = await tx
      .select({ cuentaId: asientoLineas.cuentaId })
      .from(asientoLineas)
      .where(eq(asientoLineas.asientoId, id));
    await validarCuentas(
      tx,
      autor.empresaId,
      datos.lineas.map((l) => l.cuentaId),
      new Set(anteriores.map((l) => l.cuentaId)),
    );
    await tx.delete(asientoLineas).where(eq(asientoLineas.asientoId, id));
    await insertarLineas(tx, autor.empresaId, id, datos.lineas);
    await tx
      .update(asientos)
      .set({ fecha: datos.fecha, glosa: datos.glosa, editadoPor: autor.usuarioId ?? null, editadoEn: new Date() })
      .where(eq(asientos.id, id));
    await registrarAuditoria(
      {
        empresaId: autor.empresaId,
        usuarioId: autor.usuarioId,
        accion: 'editar',
        entidad: 'asiento',
        entidadId: id,
        detalle: { numero: actual.numero, total: totalesAsiento(datos.lineas).debe },
      },
      tx,
    );
    return { id, numero: actual.numero };
  });
}

/** Anula un asiento: conserva su número y deja de sumar en los libros. */
export async function anularAsiento(db: Db, autor: Autor, id: number, motivo: string) {
  return db.transaction(async (tx) => {
    await bloquearContabilidad(tx, autor.empresaId);
    const actual = await asientoParaCambiar(tx, autor.empresaId, id);
    await tx
      .update(asientos)
      .set({ estado: 'anulado', anuladoPor: autor.usuarioId ?? null, anuladoEn: new Date(), motivoAnulacion: motivo })
      .where(eq(asientos.id, id));
    await registrarAuditoria(
      { empresaId: autor.empresaId, usuarioId: autor.usuarioId, accion: 'anular', entidad: 'asiento', entidadId: id, detalle: { numero: actual.numero, motivo } },
      tx,
    );
  });
}

export async function obtenerAsiento(db: Db, empresaId: number, id: number) {
  const [asiento] = await db
    .select({
      id: asientos.id,
      anio: asientos.anio,
      numero: asientos.numero,
      fecha: asientos.fecha,
      glosa: asientos.glosa,
      origen: asientos.origen,
      estado: asientos.estado,
      centralizacion: asientos.centralizacion,
      creadoEn: asientos.creadoEn,
      editadoEn: asientos.editadoEn,
      anuladoEn: asientos.anuladoEn,
      motivoAnulacion: asientos.motivoAnulacion,
      creadoPor: usuarios.nombre,
    })
    .from(asientos)
    .leftJoin(usuarios, eq(usuarios.id, asientos.creadoPor))
    .where(and(eq(asientos.id, id), eq(asientos.empresaId, empresaId)));
  if (!asiento) return null;
  const lineas = await db
    .select({
      id: asientoLineas.id,
      cuentaId: asientoLineas.cuentaId,
      codigo: cuentas.codigo,
      cuenta: cuentas.nombre,
      debe: asientoLineas.debe,
      haber: asientoLineas.haber,
      detalle: asientoLineas.detalle,
    })
    .from(asientoLineas)
    .innerJoin(cuentas, eq(cuentas.id, asientoLineas.cuentaId))
    .where(eq(asientoLineas.asientoId, id))
    .orderBy(asc(asientoLineas.orden));
  return { ...asiento, lineas, ...totalesAsiento(lineas) };
}

// ─── Configuración de la centralización ─────────────────────────────────────

/**
 * Cuentas de integración de la empresa. Si nunca las guardó, se sugieren las del plan
 * base que tenga (por código), para que pueda centralizar sin configurar nada.
 */
export async function obtenerConfiguracion(db: Conexion, empresaId: number): Promise<{ guardada: boolean; cuentas: ConfiguracionContable }> {
  const [fila] = await db.select().from(configuracionContable).where(eq(configuracionContable.empresaId, empresaId));
  if (fila) {
    return { guardada: true, cuentas: Object.fromEntries(CUENTAS_INTEGRACION.map((c) => [c, fila[c]])) as ConfiguracionContable };
  }
  const codigos = CUENTAS_INTEGRACION.map((c) => DATOS_CUENTA_INTEGRACION[c].codigoBase);
  const encontradas = await db
    .select({ id: cuentas.id, codigo: cuentas.codigo })
    .from(cuentas)
    .where(and(eq(cuentas.empresaId, empresaId), inArray(cuentas.codigo, codigos), eq(cuentas.imputable, true), eq(cuentas.activa, true)));
  const porCodigo = new Map(encontradas.map((c) => [c.codigo, c.id]));
  return {
    guardada: false,
    cuentas: Object.fromEntries(
      CUENTAS_INTEGRACION.map((c) => [c, porCodigo.get(DATOS_CUENTA_INTEGRACION[c].codigoBase) ?? null]),
    ) as ConfiguracionContable,
  };
}

export async function guardarConfiguracion(db: Db, autor: Autor, datos: ConfiguracionContable) {
  await db.transaction(async (tx) => {
    const ids = CUENTAS_INTEGRACION.map((c) => datos[c]).filter((v): v is number => v !== null);
    await validarCuentas(tx, autor.empresaId, ids);
    await tx
      .insert(configuracionContable)
      .values({ empresaId: autor.empresaId, ...datos })
      .onConflictDoUpdate({ target: configuracionContable.empresaId, set: { ...datos, actualizadoEn: new Date() } });
    await registrarAuditoria(
      { empresaId: autor.empresaId, usuarioId: autor.usuarioId, accion: 'editar', entidad: 'configuracion_contable', detalle: datos },
      tx,
    );
  });
}

// ─── Centralización ──────────────────────────────────────────────────────────

/** Línea con signo: positiva va al debe y negativa al haber. */
interface Movimiento {
  cuenta: CuentaIntegracion;
  monto: number;
  detalle: string;
}

const num = (v: unknown) => Number(v ?? 0);

/** Lo que se debe contabilizar de un tipo en un mes, en líneas con signo. */
async function movimientosDelMes(db: Conexion, empresaId: number, tipo: TipoCentralizacion, periodo: string): Promise<Movimiento[]> {
  const { desde, hasta } = limitesPeriodo(periodo);
  const lista: Movimiento[] = [];

  if (tipo === 'ventas') {
    const filas = await db.execute<{ es_nc: boolean; neto: string; iva: string; total: string }>(sql`
      select tipo = 'nota_credito' as es_nc, sum(neto + exento) as neto, sum(iva) as iva, sum(total) as total
      from documentos_venta
      where empresa_id = ${empresaId} and estado = 'emitido' and tipo in ('factura', 'boleta', 'nota_credito')
        and fecha between ${desde} and ${hasta}
      group by 1`);
    for (const f of filas) {
      const s = f.es_nc ? -1 : 1;
      const detalle = f.es_nc ? 'Notas de crédito emitidas' : 'Facturas y boletas emitidas';
      lista.push(
        { cuenta: 'clientes', monto: s * num(f.total), detalle },
        { cuenta: 'ventas', monto: -s * num(f.neto), detalle },
        { cuenta: 'ivaDebito', monto: -s * num(f.iva), detalle },
      );
    }
  }

  if (tipo === 'cobros') {
    // Facturas: lo que se registró como cobro. Boletas: se cobran al emitirse, en caja; sus
    // notas de crédito devuelven el dinero.
    const cobros = await db.execute<{ efectivo: boolean; monto: string }>(sql`
      select medio = 'efectivo' as efectivo, sum(monto) as monto
      from cobros_venta
      where empresa_id = ${empresaId} and fecha between ${desde} and ${hasta}
      group by 1`);
    for (const f of cobros) {
      const detalle = f.efectivo ? 'Cobros de facturas en efectivo' : 'Cobros de facturas por banco';
      lista.push(
        { cuenta: f.efectivo ? 'caja' : 'banco', monto: num(f.monto), detalle },
        { cuenta: 'clientes', monto: -num(f.monto), detalle },
      );
    }
    const boletas = await db.execute<{ es_nc: boolean; total: string }>(sql`
      select d.tipo = 'nota_credito' as es_nc, sum(d.total) as total
      from documentos_venta d
      left join documentos_venta r on r.id = d.referencia_id
      where d.empresa_id = ${empresaId} and d.estado = 'emitido' and d.fecha between ${desde} and ${hasta}
        and (d.tipo = 'boleta' or (d.tipo = 'nota_credito' and r.tipo = 'boleta'))
      group by 1`);
    for (const f of boletas) {
      const s = f.es_nc ? -1 : 1;
      const detalle = f.es_nc ? 'Devoluciones de boletas' : 'Boletas cobradas';
      lista.push({ cuenta: 'caja', monto: s * num(f.total), detalle }, { cuenta: 'clientes', monto: -s * num(f.total), detalle });
    }
  }

  if (tipo === 'compras') {
    // La mercadería se contabiliza al valor con que entró (o salió) de bodega, para que la
    // cuenta Mercaderías calce con el inventario; el resto del neto es gasto.
    const filas = await db.execute<{ es_nc: boolean; neto: string; iva: string; total: string; stock: string }>(sql`
      select d.tipo = 'nota_credito' as es_nc, sum(d.neto + d.exento) as neto, sum(d.iva) as iva, sum(d.total) as total,
        coalesce(sum((select sum(m.costo) from movimientos_inventario m
          where m.documento_compra_id = d.id and m.tipo in ('compra', 'devolucion_compra'))), 0) as stock
      from documentos_compra d
      where d.empresa_id = ${empresaId} and d.estado = 'registrado' and d.fecha between ${desde} and ${hasta}
      group by 1`);
    for (const f of filas) {
      const s = f.es_nc ? -1 : 1;
      const detalle = f.es_nc ? 'Notas de crédito de proveedores' : 'Facturas de proveedores';
      const stock = num(f.stock); // positivo al entrar, negativo al devolver
      lista.push(
        { cuenta: 'mercaderias', monto: stock, detalle },
        { cuenta: 'gastos', monto: s * num(f.neto) - stock, detalle },
        { cuenta: 'ivaCredito', monto: s * num(f.iva), detalle },
        { cuenta: 'proveedores', monto: -s * num(f.total), detalle },
      );
    }
  }

  if (tipo === 'pagos') {
    const filas = await db.execute<{ efectivo: boolean; monto: string }>(sql`
      select medio = 'efectivo' as efectivo, sum(monto) as monto
      from pagos_compra
      where empresa_id = ${empresaId} and fecha between ${desde} and ${hasta}
      group by 1`);
    for (const f of filas) {
      const detalle = f.efectivo ? 'Pagos en efectivo' : 'Pagos por banco';
      lista.push(
        { cuenta: 'proveedores', monto: num(f.monto), detalle },
        { cuenta: f.efectivo ? 'caja' : 'banco', monto: -num(f.monto), detalle },
      );
    }
  }

  if (tipo === 'costo_ventas') {
    const filas = await db.execute<{ devolucion: boolean; costo: string }>(sql`
      select tipo = 'devolucion_venta' as devolucion, sum(costo) as costo
      from movimientos_inventario
      where empresa_id = ${empresaId} and tipo in ('venta', 'devolucion_venta', 'ajuste_costo_venta') and fecha between ${desde} and ${hasta}
      group by 1`);
    for (const f of filas) {
      const costo = -num(f.costo); // las ventas salen con costo negativo
      const detalle = f.devolucion ? 'Devoluciones de clientes' : 'Costo de lo vendido';
      lista.push({ cuenta: 'costoVentas', monto: costo, detalle }, { cuenta: 'mercaderias', monto: -costo, detalle });
    }
  }

  if (tipo === 'remuneraciones') {
    // Liquidaciones emitidas del mes. La asignación familiar la paga el empleador por cuenta del
    // Estado y se rebaja al pagar las cotizaciones; los otros descuentos saldan anticipos.
    const [f] = await db.execute<{ haberes: string; asignacion: string; cotizaciones: string; impuesto: string; otros: string; liquido: string; aportes: string }>(sql`
      select coalesce(sum(total_haberes), 0) as haberes, coalesce(sum(asignacion_familiar), 0) as asignacion,
        coalesce(sum(cotizaciones_trabajador), 0) as cotizaciones, coalesce(sum(impuesto), 0) as impuesto,
        coalesce(sum(otros_descuentos), 0) as otros, coalesce(sum(liquido), 0) as liquido, coalesce(sum(aportes_empleador), 0) as aportes
      from liquidaciones
      where empresa_id = ${empresaId} and estado = 'emitida' and periodo = ${periodo}`);
    if (f && num(f.haberes) > 0) {
      const asignacion = num(f.asignacion);
      lista.push(
        { cuenta: 'remuneraciones', monto: num(f.haberes) - asignacion, detalle: 'Haberes del mes' },
        { cuenta: 'leyesSociales', monto: num(f.aportes), detalle: 'Aportes del empleador' },
        { cuenta: 'leyesSocialesPorPagar', monto: asignacion, detalle: 'Asignación familiar pagada' },
        { cuenta: 'leyesSocialesPorPagar', monto: -(num(f.cotizaciones) + num(f.aportes)), detalle: 'Cotizaciones del mes' },
        { cuenta: 'impuestoUnico', monto: -num(f.impuesto), detalle: 'Impuesto único retenido' },
        { cuenta: 'anticiposRemuneraciones', monto: -num(f.otros), detalle: 'Anticipos y otros descuentos' },
        { cuenta: 'remuneracionesPorPagar', monto: -num(f.liquido), detalle: 'Líquido a pagar' },
      );
    }
  }
  return lista;
}

/** Junta las líneas de la misma cuenta y detalle, y las pasa al debe o al haber. */
function lineasDeMovimientos(movimientos: Movimiento[], config: ConfiguracionContable): AsientoNuevo['lineas'] {
  const juntas = new Map<string, { cuentaId: number; monto: number; detalle: string }>();
  for (const m of movimientos) {
    const cuentaId = config[m.cuenta]!;
    const clave = `${cuentaId}|${m.detalle}`;
    const actual = juntas.get(clave);
    if (actual) actual.monto += m.monto;
    else juntas.set(clave, { cuentaId, monto: m.monto, detalle: m.detalle });
  }
  return [...juntas.values()]
    .filter((l) => l.monto !== 0)
    .map((l) => ({ cuentaId: l.cuentaId, debe: l.monto > 0 ? l.monto : 0, haber: l.monto < 0 ? -l.monto : 0, detalle: l.detalle }));
}

function faltantes(config: ConfiguracionContable, tipo: TipoCentralizacion): string[] {
  return CUENTAS_POR_CENTRALIZACION[tipo].filter((c) => !config[c]).map((c) => DATOS_CUENTA_INTEGRACION[c].nombre);
}

function claveCentralizacion(tipo: TipoCentralizacion, periodo: string) {
  return `${tipo}:${periodo}`;
}

function mismasLineas(a: AsientoNuevo['lineas'], b: AsientoNuevo['lineas']): boolean {
  const firma = (l: AsientoNuevo['lineas'][number]) => `${l.cuentaId}|${l.debe}|${l.haber}|${l.detalle ?? ''}`;
  const fa = a.map(firma).sort();
  const fb = b.map(firma).sort();
  return fa.length === fb.length && fa.every((x, i) => x === fb[i]);
}

export type AccionCentralizacion = 'creado' | 'actualizado' | 'sin_cambios' | 'sin_movimientos' | 'anulado';

export interface ResultadoCentralizacion {
  tipo: TipoCentralizacion;
  accion: AccionCentralizacion;
  asientoId: number | null;
  numero: number | null;
  total: number;
}

/**
 * Genera los asientos de centralización de un mes, uno por tipo. Si ya existían, los
 * reemplaza con lo que hay hoy (conservando el número), así se puede volver a centralizar
 * después de registrar o corregir documentos.
 */
export async function centralizarMes(
  db: Db,
  autor: Autor,
  periodo: string,
  tipos: TipoCentralizacion[] = [...TIPOS_CENTRALIZACION],
): Promise<ResultadoCentralizacion[]> {
  return db.transaction(async (tx) => {
    await bloquearContabilidad(tx, autor.empresaId);
    const { cuentas: config } = await obtenerConfiguracion(tx, autor.empresaId);
    const faltan = [...new Set(tipos.flatMap((t) => faltantes(config, t)))];
    if (faltan.length) {
      throw new ErrorNegocio(`Falta elegir las cuentas de ${faltan.join(', ')} en la configuración contable`, 400);
    }
    await validarCuentas(
      tx,
      autor.empresaId,
      [...new Set(tipos.flatMap((t) => CUENTAS_POR_CENTRALIZACION[t]))].map((c) => config[c]!),
    );
    const { hasta } = limitesPeriodo(periodo);
    const resultados: ResultadoCentralizacion[] = [];

    for (const tipo of tipos) {
      const lineas = lineasDeMovimientos(await movimientosDelMes(tx, autor.empresaId, tipo, periodo), config);
      const clave = claveCentralizacion(tipo, periodo);
      const [existente] = await tx
        .select({ id: asientos.id, numero: asientos.numero })
        .from(asientos)
        .where(and(eq(asientos.empresaId, autor.empresaId), eq(asientos.centralizacion, clave), eq(asientos.estado, 'vigente')))
        .for('update');
      const total = totalesAsiento(lineas).debe;

      if (lineas.length === 0) {
        if (existente) {
          await tx
            .update(asientos)
            .set({ estado: 'anulado', anuladoPor: autor.usuarioId ?? null, anuladoEn: new Date(), motivoAnulacion: 'El mes ya no tiene movimientos para centralizar' })
            .where(eq(asientos.id, existente.id));
          resultados.push({ tipo, accion: 'anulado', asientoId: existente.id, numero: existente.numero, total: 0 });
        } else {
          resultados.push({ tipo, accion: 'sin_movimientos', asientoId: null, numero: null, total: 0 });
        }
        continue;
      }

      const problema = problemaDelAsiento(lineas);
      if (problema) throw new Error(`Centralización ${tipo} ${periodo} no cuadra: ${problema}`);
      const glosa = `Centralización de ${NOMBRE_CENTRALIZACION[tipo].toLowerCase()}, ${nombrePeriodo(periodo)}`;

      if (existente) {
        const actuales = await tx
          .select({ cuentaId: asientoLineas.cuentaId, debe: asientoLineas.debe, haber: asientoLineas.haber, detalle: asientoLineas.detalle })
          .from(asientoLineas)
          .where(eq(asientoLineas.asientoId, existente.id));
        if (mismasLineas(actuales, lineas)) {
          resultados.push({ tipo, accion: 'sin_cambios', asientoId: existente.id, numero: existente.numero, total });
          continue;
        }
        await tx.delete(asientoLineas).where(eq(asientoLineas.asientoId, existente.id));
        await insertarLineas(tx, autor.empresaId, existente.id, lineas);
        await tx
          .update(asientos)
          .set({ fecha: hasta, glosa, editadoPor: autor.usuarioId ?? null, editadoEn: new Date() })
          .where(eq(asientos.id, existente.id));
        resultados.push({ tipo, accion: 'actualizado', asientoId: existente.id, numero: existente.numero, total });
      } else {
        const creado = await insertarAsiento(tx, autor, { fecha: hasta, glosa, lineas }, 'centralizacion', clave);
        resultados.push({ tipo, accion: 'creado', asientoId: creado.id, numero: creado.numero, total });
      }
    }

    await registrarAuditoria(
      {
        empresaId: autor.empresaId,
        usuarioId: autor.usuarioId,
        accion: 'centralizar',
        entidad: 'asiento',
        detalle: { periodo, resultados: resultados.map((r) => ({ tipo: r.tipo, accion: r.accion, numero: r.numero })) },
      },
      tx,
    );
    return resultados;
  });
}

export interface EstadoMes {
  periodo: string;
  tipos: Record<
    TipoCentralizacion,
    { asientoId: number | null; numero: number | null; total: number; totalActual: number | null; desactualizado: boolean }
  >;
}

/**
 * Situación de la centralización de cada mes de un año: qué asiento existe y si los
 * documentos cambiaron desde entonces. Llega hasta el mes actual.
 */
export async function estadoCentralizacion(db: Db, empresaId: number, anio: number, hasta: string): Promise<{ completa: boolean; meses: EstadoMes[] }> {
  const { cuentas: config } = await obtenerConfiguracion(db, empresaId);
  const existentes = await db
    .select({
      id: asientos.id,
      numero: asientos.numero,
      centralizacion: asientos.centralizacion,
      total: sql<number>`(select coalesce(sum(l.debe), 0) from asiento_lineas l where l.asiento_id = "asientos"."id")`.mapWith(Number),
    })
    .from(asientos)
    .where(and(eq(asientos.empresaId, empresaId), eq(asientos.origen, 'centralizacion'), eq(asientos.estado, 'vigente'), eq(asientos.anio, anio)));
  const porClave = new Map(existentes.map((a) => [a.centralizacion, a]));
  const completa = CUENTAS_INTEGRACION.every((c) => config[c]);

  const meses: EstadoMes[] = [];
  for (let mes = 1; mes <= 12; mes++) {
    const periodo = `${anio}-${String(mes).padStart(2, '0')}`;
    if (`${periodo}-01` > hasta) break;
    const tipos = {} as EstadoMes['tipos'];
    for (const tipo of TIPOS_CENTRALIZACION) {
      const existente = porClave.get(claveCentralizacion(tipo, periodo));
      let totalActual: number | null = null;
      let desactualizado = false;
      if (faltantes(config, tipo).length === 0) {
        const lineas = lineasDeMovimientos(await movimientosDelMes(db, empresaId, tipo, periodo), config);
        totalActual = totalesAsiento(lineas).debe;
        if (existente) {
          const actuales = await db
            .select({ cuentaId: asientoLineas.cuentaId, debe: asientoLineas.debe, haber: asientoLineas.haber, detalle: asientoLineas.detalle })
            .from(asientoLineas)
            .where(eq(asientoLineas.asientoId, existente.id));
          desactualizado = !mismasLineas(actuales, lineas);
        } else {
          desactualizado = lineas.length > 0;
        }
      }
      tipos[tipo] = {
        asientoId: existente?.id ?? null,
        numero: existente?.numero ?? null,
        total: existente?.total ?? 0,
        totalActual,
        desactualizado,
      };
    }
    meses.push({ periodo, tipos });
  }
  return { completa, meses };
}

// ─── Libros ──────────────────────────────────────────────────────────────────

/** Debe y haber de cada cuenta con movimientos vigentes entre dos fechas. */
export async function sumasPorCuenta(db: Db, empresaId: number, desde: string, hasta: string): Promise<(SumasCuenta & { id: number })[]> {
  const filas = await db
    .select({
      id: cuentas.id,
      codigo: cuentas.codigo,
      nombre: cuentas.nombre,
      tipo: cuentas.tipo,
      debe: sql<number>`sum(${asientoLineas.debe})`.mapWith(Number),
      haber: sql<number>`sum(${asientoLineas.haber})`.mapWith(Number),
    })
    .from(asientoLineas)
    .innerJoin(asientos, eq(asientos.id, asientoLineas.asientoId))
    .innerJoin(cuentas, eq(cuentas.id, asientoLineas.cuentaId))
    .where(
      and(
        eq(asientoLineas.empresaId, empresaId),
        eq(asientos.estado, 'vigente'),
        gte(asientos.fecha, desde),
        lte(asientos.fecha, hasta),
      ),
    )
    .groupBy(cuentas.id, cuentas.codigo, cuentas.nombre, cuentas.tipo);
  return filas.sort((a, b) => compararCodigos(a.codigo, b.codigo));
}

/**
 * Libro mayor de una cuenta: saldo anterior y cada movimiento con su saldo acumulado.
 * Las cuentas de resultado parten de cero cada 1 de enero; las de balance arrastran todo.
 */
export async function libroMayor(db: Db, empresaId: number, cuentaId: number, desde: string, hasta: string) {
  const [cuenta] = await db
    .select({ id: cuentas.id, codigo: cuentas.codigo, nombre: cuentas.nombre, tipo: cuentas.tipo })
    .from(cuentas)
    .where(and(eq(cuentas.id, cuentaId), eq(cuentas.empresaId, empresaId)));
  if (!cuenta) return null;

  const inicio = esCuentaDeResultado(cuenta.tipo) ? `${desde.slice(0, 4)}-01-01` : null;
  const filtrosAnterior = [
    eq(asientoLineas.empresaId, empresaId),
    eq(asientoLineas.cuentaId, cuentaId),
    eq(asientos.estado, 'vigente'),
    lt(asientos.fecha, desde),
  ];
  if (inicio) filtrosAnterior.push(gte(asientos.fecha, inicio));
  const [anterior] = await db
    .select({
      saldo: sql<number>`coalesce(sum(${asientoLineas.debe} - ${asientoLineas.haber}), 0)`.mapWith(Number),
    })
    .from(asientoLineas)
    .innerJoin(asientos, eq(asientos.id, asientoLineas.asientoId))
    .where(and(...filtrosAnterior));

  const filas = await db
    .select({
      asientoId: asientos.id,
      numero: asientos.numero,
      fecha: asientos.fecha,
      glosa: asientos.glosa,
      detalle: asientoLineas.detalle,
      debe: asientoLineas.debe,
      haber: asientoLineas.haber,
    })
    .from(asientoLineas)
    .innerJoin(asientos, eq(asientos.id, asientoLineas.asientoId))
    .where(
      and(
        eq(asientoLineas.empresaId, empresaId),
        eq(asientoLineas.cuentaId, cuentaId),
        eq(asientos.estado, 'vigente'),
        gte(asientos.fecha, desde),
        lte(asientos.fecha, hasta),
      ),
    )
    .orderBy(asc(asientos.fecha), asc(asientos.numero), asc(asientoLineas.orden))
    .limit(20000);

  const saldoAnterior = anterior?.saldo ?? 0;
  let saldo = saldoAnterior;
  const movimientos = filas.map((f) => {
    saldo += f.debe - f.haber;
    return { ...f, saldo };
  });
  const { debe, haber } = totalesAsiento(filas);
  return { cuenta, desde, hasta, saldoAnterior, movimientos, debe, haber, saldoFinal: saldo };
}
