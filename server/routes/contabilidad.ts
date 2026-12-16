import { Router, type Response } from 'express';
import { and, desc, eq, gte, ilike, lte, or, sql, type SQL } from 'drizzle-orm';
import { obtenerDb } from '../db/index.ts';
import { asientoLineas, asientos, cuentas } from '../db/schema.ts';
import { crearXlsx, enviarXlsx, hoyEnChile, type ColumnaExcel } from '../services/excel.ts';
import { ErrorNegocio } from '../services/errores.ts';
import {
  leerImportacion,
  modoImportacion,
  recibirExcel,
  type DefinicionImportacion,
  type ErrorDeFila,
} from '../services/importacion.ts';
import {
  anularAsiento,
  centralizarMes,
  crearAsiento,
  crearAsientosImportados,
  editarAsiento,
  estadoCentralizacion,
  guardarConfiguracion,
  libroMayor,
  obtenerAsiento,
  obtenerConfiguracion,
  sumasPorCuenta,
} from '../services/contabilidad.ts';
import { idDeRuta, validar } from '../validar.ts';
import { parsearFecha, parsearMonto, textoDeCelda } from '../../shared/celdas.ts';
import { esFechaIso, formatearDia, hoyIso } from '../../shared/formato.ts';
import {
  ORIGENES_ASIENTO,
  anularAsientoSchema,
  asientoSchema,
  calcularBalance,
  centralizarSchema,
  configuracionContableSchema,
  problemaDelAsiento,
  totalesAsiento,
  type AsientoNuevo,
  type OrigenAsiento,
} from '../../shared/contabilidad.ts';

/**
 * Contabilidad de la empresa activa: libro diario, mayor, balance y centralización.
 * Solo administración y contabilidad entran aquí (se exige al montar la ruta).
 */
export const rutasContabilidad = Router();

const PESOS = '#,##0';

function responderError(e: unknown, res: Response) {
  if (e instanceof ErrorNegocio) return res.status(e.estado).json({ error: e.message, campo: e.campo });
  throw e;
}

function texto(valor: unknown): string | undefined {
  return typeof valor === 'string' && valor.trim() ? valor.trim().slice(0, 100) : undefined;
}

/** Rango de fechas de la consulta. Sin fechas, el año en curso. */
function rango(q: Record<string, unknown>): { desde: string; hasta: string } | string {
  const hoy = hoyIso();
  const desde = texto(q.desde) ?? `${hoy.slice(0, 4)}-01-01`;
  const hasta = texto(q.hasta) ?? `${hoy.slice(0, 4)}-12-31`;
  if (!esFechaIso(desde)) return 'La fecha desde no es válida';
  if (!esFechaIso(hasta)) return 'La fecha hasta no es válida';
  if (desde > hasta) return 'La fecha desde es posterior a la fecha hasta';
  return { desde, hasta };
}

// ─── Libro diario ────────────────────────────────────────────────────────────

const totalAsiento = sql<number>`(select coalesce(sum(l.debe), 0) from asiento_lineas l where l.asiento_id = "asientos"."id")`.mapWith(Number);

function filtrosDiario(empresaId: number, q: Record<string, unknown>): SQL[] | string {
  const r = rango(q);
  if (typeof r === 'string') return r;
  const filtros: SQL[] = [eq(asientos.empresaId, empresaId), gte(asientos.fecha, r.desde), lte(asientos.fecha, r.hasta)];
  const origen = texto(q.origen);
  if (origen) {
    if (!ORIGENES_ASIENTO.includes(origen as OrigenAsiento)) return 'Origen no válido';
    filtros.push(eq(asientos.origen, origen as OrigenAsiento));
  }
  if (q.anulados !== '1') filtros.push(eq(asientos.estado, 'vigente'));
  const buscar = texto(q.buscar);
  if (buscar) {
    const patron = `%${buscar.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
    const condiciones = [ilike(asientos.glosa, patron)];
    if (/^\d{1,9}$/.test(buscar)) condiciones.push(eq(asientos.numero, Number(buscar)));
    filtros.push(or(...condiciones)!);
  }
  return filtros;
}

rutasContabilidad.get('/asientos', async (req, res) => {
  const filtros = filtrosDiario(req.empresaId!, req.query);
  if (typeof filtros === 'string') return res.status(400).json({ error: filtros });
  const lista = await obtenerDb()
    .select({
      id: asientos.id,
      anio: asientos.anio,
      numero: asientos.numero,
      fecha: asientos.fecha,
      glosa: asientos.glosa,
      origen: asientos.origen,
      estado: asientos.estado,
      total: totalAsiento,
    })
    .from(asientos)
    .where(and(...filtros))
    .orderBy(desc(asientos.fecha), desc(asientos.numero))
    .limit(1000);
  res.json(lista);
});

const COLUMNAS_DIARIO: ColumnaExcel[] = [
  { titulo: 'Asiento', ancho: 9 },
  { titulo: 'Fecha', ancho: 12 },
  { titulo: 'Glosa', ancho: 40 },
  { titulo: 'Cuenta', ancho: 12 },
  { titulo: 'Nombre cuenta', ancho: 32 },
  { titulo: 'Detalle', ancho: 30 },
  { titulo: 'Debe', ancho: 15, formato: PESOS },
  { titulo: 'Haber', ancho: 15, formato: PESOS },
];

/**
 * Libro diario a Excel, una fila por línea. Tiene las mismas columnas que la plantilla de
 * importación, así un libro exportado se puede corregir y volver a subir en otra empresa.
 */
rutasContabilidad.get('/asientos/exportar', async (req, res) => {
  const filtros = filtrosDiario(req.empresaId!, { ...req.query, anulados: undefined });
  if (typeof filtros === 'string') return res.status(400).json({ error: filtros });
  const filas = await obtenerDb()
    .select({
      numero: asientos.numero,
      fecha: asientos.fecha,
      glosa: asientos.glosa,
      codigo: cuentas.codigo,
      cuenta: cuentas.nombre,
      detalle: asientoLineas.detalle,
      debe: asientoLineas.debe,
      haber: asientoLineas.haber,
    })
    .from(asientoLineas)
    .innerJoin(asientos, eq(asientos.id, asientoLineas.asientoId))
    .innerJoin(cuentas, eq(cuentas.id, asientoLineas.cuentaId))
    .where(and(...filtros))
    .orderBy(asientos.fecha, asientos.numero, asientoLineas.orden)
    .limit(50000);
  const { debe, haber } = totalesAsiento(filas);
  const cuerpo = filas.map((f) => [f.numero, formatearDia(f.fecha), f.glosa, f.codigo, f.cuenta, f.detalle ?? '', f.debe, f.haber]);
  cuerpo.push([null as unknown as number, '', 'Totales', '', '', '', debe, haber]);
  enviarXlsx(res, `libro-diario-${hoyEnChile()}.xlsx`, await crearXlsx('Libro diario', COLUMNAS_DIARIO, cuerpo));
});

rutasContabilidad.get('/asientos/plantilla', async (_req, res) => {
  const ejemplo = [
    [1, '02-01-2026', 'Aporte de capital', '1.1.02', 'Banco', 'Depósito inicial', 5000000, 0],
    [1, '', '', '3.1.01', 'Capital', '', 0, 5000000],
    [2, '05-01-2026', 'Pago de arriendo de enero', '4.1.05', 'Arriendos', '', 400000, 0],
    [2, '', '', '1.1.02', 'Banco', 'Transferencia', 0, 400000],
  ];
  enviarXlsx(res, 'plantilla-asientos.xlsx', await crearXlsx('Asientos', COLUMNAS_DIARIO, ejemplo));
});

type CampoAsiento = 'asiento' | 'fecha' | 'glosa' | 'cuenta' | 'detalle' | 'debe' | 'haber';

interface FilaAsiento {
  asiento: string;
  fecha: string | null;
  glosa: string;
  codigo: string;
  detalle: string;
  debe: number;
  haber: number;
}

const importacionAsientos: DefinicionImportacion<CampoAsiento, FilaAsiento> = {
  campos: {
    asiento: { titulos: ['asiento', 'n° asiento', 'numero asiento', 'comprobante', 'n° comprobante', 'numero'], obligatorio: true },
    fecha: { titulos: ['fecha'], obligatorio: true },
    glosa: { titulos: ['glosa', 'descripcion', 'concepto'], obligatorio: true },
    cuenta: { titulos: ['cuenta', 'codigo', 'codigo cuenta', 'cod. cuenta', 'cod cuenta'], obligatorio: true },
    detalle: { titulos: ['detalle', 'glosa linea', 'detalle linea'], obligatorio: false },
    debe: { titulos: ['debe', 'cargo', 'cargos', 'debito'], obligatorio: true },
    haber: { titulos: ['haber', 'abono', 'abonos', 'credito'], obligatorio: true },
  },
  leerFila(celda) {
    const asiento = textoDeCelda(celda('asiento'));
    if (!asiento) return { error: 'Falta el número de asiento que agrupa las líneas' };
    const valorFecha = celda('fecha');
    const vacia = valorFecha === null || valorFecha === undefined || textoDeCelda(valorFecha) === '';
    const fecha = vacia ? null : parsearFecha(valorFecha);
    if (!vacia && !fecha) return { error: `La fecha "${textoDeCelda(valorFecha)}" no es válida. Usa dd-mm-aaaa` };
    const codigo = textoDeCelda(celda('cuenta'));
    if (!codigo) return { error: 'Falta el código de la cuenta' };
    const debe = parsearMonto(celda('debe'));
    const haber = parsearMonto(celda('haber'));
    if (debe === null) return { error: 'El debe debe ser un monto en pesos enteros' };
    if (haber === null) return { error: 'El haber debe ser un monto en pesos enteros' };
    if (debe > 0 && haber > 0) return { error: 'El monto va al debe o al haber, no a ambos' };
    if (debe === 0 && haber === 0) return { error: 'Falta el monto en el debe o en el haber' };
    return {
      dato: {
        asiento,
        fecha,
        glosa: textoDeCelda(celda('glosa')).slice(0, 200),
        codigo,
        detalle: textoDeCelda(celda('detalle')).slice(0, 200),
        debe,
        haber,
      },
    };
  },
  nombreClave: 'El asiento',
};

/**
 * Importa asientos desde Excel. Las filas con el mismo número de asiento forman un asiento;
 * la fecha y la glosa se toman de su primera fila. Cada asiento recibe el siguiente número
 * correlativo del sistema. Con modo=revisar solo muestra lo que pasaría; con modo=guardar
 * se guarda todo o nada.
 */
rutasContabilidad.post('/asientos/importar', recibirExcel, async (req, res) => {
  const lectura = await leerImportacion(req.file!.buffer, importacionAsientos);
  if (!lectura.ok) return res.status(400).json({ error: lectura.error });
  const empresaId = req.empresaId!;
  const errores: ErrorDeFila[] = [...lectura.errores];

  const plan = await obtenerDb()
    .select({ id: cuentas.id, codigo: cuentas.codigo, nombre: cuentas.nombre, imputable: cuentas.imputable, activa: cuentas.activa })
    .from(cuentas)
    .where(eq(cuentas.empresaId, empresaId));
  const porCodigo = new Map(plan.map((c) => [c.codigo, c]));

  // Agrupa en el orden en que aparecen en el Excel.
  const grupos = new Map<string, { fila: number; filas: { fila: number; dato: FilaAsiento }[] }>();
  for (const f of lectura.filas) {
    const g = grupos.get(f.dato.asiento);
    if (g) g.filas.push(f);
    else grupos.set(f.dato.asiento, { fila: f.fila, filas: [f] });
  }

  const lista: AsientoNuevo[] = [];
  for (const [clave, g] of grupos) {
    const primera = g.filas[0]!.dato;
    if (!primera.fecha) {
      errores.push({ fila: g.fila, error: `El asiento ${clave} no tiene fecha en su primera fila` });
      continue;
    }
    if (!primera.glosa) {
      errores.push({ fila: g.fila, error: `El asiento ${clave} no tiene glosa en su primera fila` });
      continue;
    }
    const otraFecha = g.filas.find((f) => f.dato.fecha && f.dato.fecha !== primera.fecha);
    if (otraFecha) {
      errores.push({ fila: otraFecha.fila, error: `El asiento ${clave} trae dos fechas distintas` });
      continue;
    }
    let malo = false;
    const lineas: AsientoNuevo['lineas'] = [];
    for (const { fila, dato } of g.filas) {
      const cuenta = porCodigo.get(dato.codigo);
      const problema = !cuenta
        ? `La cuenta ${dato.codigo} no está en el plan de cuentas`
        : !cuenta.imputable
          ? `La cuenta ${dato.codigo} ${cuenta.nombre} es de grupo y no recibe movimientos`
          : !cuenta.activa
            ? `La cuenta ${dato.codigo} ${cuenta.nombre} está desactivada`
            : null;
      if (problema) {
        errores.push({ fila, error: problema });
        malo = true;
        continue;
      }
      lineas.push({ cuentaId: cuenta!.id, debe: dato.debe, haber: dato.haber, detalle: dato.detalle || null });
    }
    if (malo) continue;
    const problema = problemaDelAsiento(lineas);
    if (problema) {
      errores.push({ fila: g.fila, error: `Asiento ${clave}: ${problema}` });
      continue;
    }
    lista.push({ fecha: primera.fecha, glosa: primera.glosa, lineas });
  }
  errores.sort((a, b) => (a.fila || Infinity) - (b.fila || Infinity));

  const total = lista.reduce((s, a) => s + totalesAsiento(a.lineas).debe, 0);
  const modo = modoImportacion(req);
  const guardar = modo === 'guardar' && errores.length === 0 && lista.length > 0;
  let numeros: number[] = [];
  if (guardar) {
    try {
      numeros = await crearAsientosImportados(
        obtenerDb(),
        { empresaId, usuarioId: req.usuarioId },
        lista,
        Buffer.from(req.file!.originalname, 'latin1').toString('utf8'),
      );
    } catch (e) {
      return responderError(e, res);
    }
  }
  res.status(modo === 'guardar' && !guardar ? 422 : 200).json({
    nuevas: lista.length,
    actualizadas: 0,
    sinCambios: 0,
    filas: lectura.filas.length,
    asientos: lista.length,
    total,
    numeros: numeros.length ? { desde: Math.min(...numeros), hasta: Math.max(...numeros) } : null,
    guardado: guardar,
    errores: errores.slice(0, 60),
    columnas: lectura.columnas,
  });
});

rutasContabilidad.get('/asientos/:id', async (req, res) => {
  const id = idDeRuta(req.params.id);
  if (!id) return res.status(400).json({ error: 'Asiento no válido' });
  const asiento = await obtenerAsiento(obtenerDb(), req.empresaId!, id);
  if (!asiento) return res.status(404).json({ error: 'Asiento no encontrado' });
  res.json(asiento);
});

rutasContabilidad.post('/asientos', async (req, res) => {
  const datos = validar(asientoSchema, req.body, res);
  if (!datos) return;
  try {
    const creado = await crearAsiento(obtenerDb(), { empresaId: req.empresaId!, usuarioId: req.usuarioId }, datos);
    res.status(201).json(await obtenerAsiento(obtenerDb(), req.empresaId!, creado.id));
  } catch (e) {
    responderError(e, res);
  }
});

rutasContabilidad.put('/asientos/:id', async (req, res) => {
  const id = idDeRuta(req.params.id);
  if (!id) return res.status(400).json({ error: 'Asiento no válido' });
  const datos = validar(asientoSchema, req.body, res);
  if (!datos) return;
  try {
    await editarAsiento(obtenerDb(), { empresaId: req.empresaId!, usuarioId: req.usuarioId }, id, datos);
    res.json(await obtenerAsiento(obtenerDb(), req.empresaId!, id));
  } catch (e) {
    responderError(e, res);
  }
});

rutasContabilidad.post('/asientos/:id/anular', async (req, res) => {
  const id = idDeRuta(req.params.id);
  if (!id) return res.status(400).json({ error: 'Asiento no válido' });
  const datos = validar(anularAsientoSchema, req.body, res);
  if (!datos) return;
  try {
    await anularAsiento(obtenerDb(), { empresaId: req.empresaId!, usuarioId: req.usuarioId }, id, datos.motivo);
    res.json(await obtenerAsiento(obtenerDb(), req.empresaId!, id));
  } catch (e) {
    responderError(e, res);
  }
});

// ─── Libro mayor ─────────────────────────────────────────────────────────────

async function mayorDeConsulta(req: { empresaId?: number; query: Record<string, unknown> }, res: Response) {
  const cuentaId = idDeRuta(req.query.cuentaId);
  if (!cuentaId) {
    res.status(400).json({ error: 'Elige una cuenta' });
    return null;
  }
  const r = rango(req.query);
  if (typeof r === 'string') {
    res.status(400).json({ error: r });
    return null;
  }
  const mayor = await libroMayor(obtenerDb(), req.empresaId!, cuentaId, r.desde, r.hasta);
  if (!mayor) res.status(404).json({ error: 'Cuenta no encontrada' });
  return mayor;
}

rutasContabilidad.get('/mayor', async (req, res) => {
  const mayor = await mayorDeConsulta(req, res);
  if (mayor) res.json(mayor);
});

rutasContabilidad.get('/mayor/exportar', async (req, res) => {
  const mayor = await mayorDeConsulta(req, res);
  if (!mayor) return;
  const columnas: ColumnaExcel[] = [
    { titulo: 'Fecha', ancho: 12 },
    { titulo: 'Asiento', ancho: 9 },
    { titulo: 'Glosa', ancho: 40 },
    { titulo: 'Detalle', ancho: 30 },
    { titulo: 'Debe', ancho: 15, formato: PESOS },
    { titulo: 'Haber', ancho: 15, formato: PESOS },
    { titulo: 'Saldo', ancho: 16, formato: PESOS },
  ];
  const filas: (string | number | null)[][] = [
    [formatearDia(mayor.desde), null, 'Saldo anterior', '', null, null, mayor.saldoAnterior],
    ...mayor.movimientos.map((m) => [formatearDia(m.fecha), m.numero, m.glosa, m.detalle ?? '', m.debe, m.haber, m.saldo]),
    ['', null, 'Totales del período', '', mayor.debe, mayor.haber, mayor.saldoFinal],
  ];
  const nombre = `mayor-${mayor.cuenta.codigo.replace(/[^0-9A-Za-z.-]/g, '')}-${hoyEnChile()}.xlsx`;
  enviarXlsx(res, nombre, await crearXlsx(`${mayor.cuenta.codigo} ${mayor.cuenta.nombre}`, columnas, filas));
});

// ─── Balance de 8 columnas ───────────────────────────────────────────────────

async function balanceDeConsulta(req: { empresaId?: number; query: Record<string, unknown> }, res: Response) {
  const r = rango(req.query);
  if (typeof r === 'string') {
    res.status(400).json({ error: r });
    return null;
  }
  const sumas = await sumasPorCuenta(obtenerDb(), req.empresaId!, r.desde, r.hasta);
  return { ...r, ...calcularBalance(sumas) };
}

rutasContabilidad.get('/balance', async (req, res) => {
  const balance = await balanceDeConsulta(req, res);
  if (balance) res.json(balance);
});

rutasContabilidad.get('/balance/exportar', async (req, res) => {
  const b = await balanceDeConsulta(req, res);
  if (!b) return;
  const titulos = ['Débitos', 'Créditos', 'Deudor', 'Acreedor', 'Activo', 'Pasivo', 'Pérdida', 'Ganancia'];
  const columnas: ColumnaExcel[] = [
    { titulo: 'Código', ancho: 12 },
    { titulo: 'Cuenta', ancho: 34 },
    ...titulos.map((titulo) => ({ titulo, ancho: 15, formato: PESOS })),
  ];
  const valores = (c: typeof b.totales) => [c.debitos, c.creditos, c.deudor, c.acreedor, c.activo, c.pasivo, c.perdida, c.ganancia];
  const enCero = (v: number) => (v === 0 ? null : v);
  const resultadoFila = [
    null,
    null,
    null,
    null,
    b.resultado < 0 ? -b.resultado : null,
    b.resultado > 0 ? b.resultado : null,
    b.resultado > 0 ? b.resultado : null,
    b.resultado < 0 ? -b.resultado : null,
  ];
  const filas: (string | number | null)[][] = [
    ...b.filas.map((f) => [f.codigo, f.nombre, ...valores(f).map(enCero)]),
    ['', 'Subtotales', ...valores(b.subtotales)],
    ['', b.resultado >= 0 ? 'Utilidad del ejercicio' : 'Pérdida del ejercicio', ...resultadoFila],
    ['', 'Totales', ...valores(b.totales)],
  ];
  enviarXlsx(
    res,
    `balance-8-columnas-${b.desde}-al-${b.hasta}.xlsx`,
    await crearXlsx('Balance', columnas, filas),
  );
});

// ─── Centralización y su configuración ──────────────────────────────────────

rutasContabilidad.get('/configuracion', async (req, res) => {
  res.json(await obtenerConfiguracion(obtenerDb(), req.empresaId!));
});

rutasContabilidad.put('/configuracion', async (req, res) => {
  const datos = validar(configuracionContableSchema, req.body, res);
  if (!datos) return;
  try {
    await guardarConfiguracion(obtenerDb(), { empresaId: req.empresaId!, usuarioId: req.usuarioId }, datos);
    res.json(await obtenerConfiguracion(obtenerDb(), req.empresaId!));
  } catch (e) {
    responderError(e, res);
  }
});

rutasContabilidad.get('/centralizacion', async (req, res) => {
  const hoy = hoyIso();
  const anio = Number(texto(req.query.anio) ?? hoy.slice(0, 4));
  if (!Number.isInteger(anio) || anio < 1900 || anio > 2200) return res.status(400).json({ error: 'El año no es válido' });
  const hasta = anio < Number(hoy.slice(0, 4)) ? `${anio}-12-31` : hoy;
  res.json({ anio, ...(await estadoCentralizacion(obtenerDb(), req.empresaId!, anio, hasta)) });
});

rutasContabilidad.post('/centralizar', async (req, res) => {
  const datos = validar(centralizarSchema, req.body, res);
  if (!datos) return;
  try {
    const resultados = await centralizarMes(
      obtenerDb(),
      { empresaId: req.empresaId!, usuarioId: req.usuarioId },
      datos.periodo,
      datos.tipos,
    );
    res.json({ periodo: datos.periodo, resultados });
  } catch (e) {
    responderError(e, res);
  }
});

