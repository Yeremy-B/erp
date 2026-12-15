import { and, asc, eq, gt, sql } from 'drizzle-orm';
import type { Db } from '../db/index.ts';
import { cuentas, documentosCompra, documentosVenta } from '../db/schema.ts';
import { obtenerConfiguracion } from './contabilidad.ts';
import { saldoCompra } from './compras.ts';
import { saldoVenta } from './ventas.ts';
import { esCuentaDeResultado, limitesPeriodo, type TipoCuenta } from '../../shared/contabilidad.ts';
import {
  agruparCuentas,
  calcularIvaMensual,
  type BalanceGeneral,
  type CuentaConSaldo,
  type DocumentoConSaldo,
  type EstadoResultados,
} from '../../shared/reportes.ts';

const num = (v: unknown) => Number(v ?? 0);

// ─── Libros de compra y venta ────────────────────────────────────────────────

export interface FilaLibro {
  id: number;
  tipo: string;
  folio: number;
  fecha: string;
  rut: string;
  razonSocial: string;
  /** Montos con signo: las notas de crédito restan. */
  exento: number;
  neto: number;
  iva: number;
  total: number;
}

export interface ResumenLibro {
  tipo: string;
  cantidad: number;
  exento: number;
  neto: number;
  iva: number;
  total: number;
}

function resumir(filas: FilaLibro[]) {
  const porTipo = new Map<string, ResumenLibro>();
  const totales = { cantidad: 0, exento: 0, neto: 0, iva: 0, total: 0 };
  for (const f of filas) {
    let r = porTipo.get(f.tipo);
    if (!r) {
      r = { tipo: f.tipo, cantidad: 0, exento: 0, neto: 0, iva: 0, total: 0 };
      porTipo.set(f.tipo, r);
    }
    for (const x of [r, totales]) {
      x.cantidad += 1;
      x.exento += f.exento;
      x.neto += f.neto;
      x.iva += f.iva;
      x.total += f.total;
    }
  }
  return { resumen: [...porTipo.values()], totales };
}

/** Facturas, boletas y notas de crédito emitidas en un mes. */
export async function libroVentas(db: Db, empresaId: number, periodo: string) {
  const { desde, hasta } = limitesPeriodo(periodo);
  const filas = await db.execute<Record<string, unknown>>(sql`
    select id, tipo, folio, fecha::text as fecha, coalesce(cliente_rut, '') as rut, coalesce(cliente_razon_social, '') as razon_social,
      exento, neto, iva, total
    from documentos_venta
    where empresa_id = ${empresaId} and estado = 'emitido' and tipo in ('factura', 'boleta', 'nota_credito')
      and fecha between ${desde} and ${hasta}
    order by case tipo when 'factura' then 1 when 'boleta' then 2 else 3 end, folio`);
  const documentos: FilaLibro[] = filas.map((f) => {
    const s = f.tipo === 'nota_credito' ? -1 : 1;
    return {
      id: num(f.id),
      tipo: String(f.tipo),
      folio: num(f.folio),
      fecha: String(f.fecha),
      rut: String(f.rut),
      razonSocial: String(f.razon_social),
      exento: s * num(f.exento),
      neto: s * num(f.neto),
      iva: s * num(f.iva),
      total: s * num(f.total),
    };
  });
  return { periodo, documentos, ...resumir(documentos) };
}

/** Facturas y notas de crédito de proveedores registradas en un mes. */
export async function libroCompras(db: Db, empresaId: number, periodo: string) {
  const { desde, hasta } = limitesPeriodo(periodo);
  const filas = await db.execute<Record<string, unknown>>(sql`
    select id, tipo, folio, fecha::text as fecha, proveedor_rut as rut, proveedor_razon_social as razon_social,
      exento, neto, iva, total
    from documentos_compra
    where empresa_id = ${empresaId} and estado = 'registrado' and fecha between ${desde} and ${hasta}
    order by fecha, proveedor_razon_social, folio`);
  const documentos: FilaLibro[] = filas.map((f) => {
    const s = f.tipo === 'nota_credito' ? -1 : 1;
    return {
      id: num(f.id),
      tipo: String(f.tipo),
      folio: num(f.folio),
      fecha: String(f.fecha),
      rut: String(f.rut),
      razonSocial: String(f.razon_social),
      exento: s * num(f.exento),
      neto: s * num(f.neto),
      iva: s * num(f.iva),
      total: s * num(f.total),
    };
  });
  return { periodo, documentos, ...resumir(documentos) };
}

// ─── IVA ─────────────────────────────────────────────────────────────────────

/**
 * IVA débito y crédito de cada mes del año hasta el mes de corte, con el remanente arrastrado
 * desde enero. El remanente de diciembre del año anterior se calcula con todo lo anterior.
 */
export async function resumenIva(db: Db, empresaId: number, anio: number, hastaPeriodo: string) {
  const porMes = async (desde: string, hasta: string) => {
    const ventas = await db.execute<{ mes: string; iva: string }>(sql`
      select to_char(fecha, 'YYYY-MM') as mes, sum(case when tipo = 'nota_credito' then -iva else iva end) as iva
      from documentos_venta
      where empresa_id = ${empresaId} and estado = 'emitido' and tipo in ('factura', 'boleta', 'nota_credito')
        and fecha between ${desde} and ${hasta}
      group by 1`);
    const compras = await db.execute<{ mes: string; iva: string }>(sql`
      select to_char(fecha, 'YYYY-MM') as mes, sum(case when tipo = 'nota_credito' then -iva else iva end) as iva
      from documentos_compra
      where empresa_id = ${empresaId} and estado = 'registrado' and fecha between ${desde} and ${hasta}
      group by 1`);
    return { ventas: new Map(ventas.map((f) => [f.mes, num(f.iva)])), compras: new Map(compras.map((f) => [f.mes, num(f.iva)])) };
  };

  // Remanente que viene de años anteriores: se recorre mes a mes todo lo previo.
  const previos = await porMes('1900-01-01', `${anio - 1}-12-31`);
  const mesesPrevios = [...new Set([...previos.ventas.keys(), ...previos.compras.keys()])].sort();
  let remanenteInicial = 0;
  if (mesesPrevios.length > 0) {
    const lista: { periodo: string; debito: number; credito: number }[] = [];
    for (let p = mesesPrevios[0]!; p <= `${anio - 1}-12`; p = siguientePeriodo(p)) {
      lista.push({ periodo: p, debito: previos.ventas.get(p) ?? 0, credito: previos.compras.get(p) ?? 0 });
    }
    remanenteInicial = calcularIvaMensual(lista).at(-1)?.remanente ?? 0;
  }

  const del = await porMes(`${anio}-01-01`, `${anio}-12-31`);
  const meses: { periodo: string; debito: number; credito: number }[] = [];
  for (let m = 1; m <= 12; m++) {
    const p = `${anio}-${String(m).padStart(2, '0')}`;
    if (p > hastaPeriodo) break;
    meses.push({ periodo: p, debito: del.ventas.get(p) ?? 0, credito: del.compras.get(p) ?? 0 });
  }
  return { anio, remanenteInicial, meses: calcularIvaMensual(meses, remanenteInicial) };
}

function siguientePeriodo(periodo: string): string {
  const [a, m] = periodo.split('-').map(Number) as [number, number];
  return m === 12 ? `${a + 1}-01` : `${a}-${String(m + 1).padStart(2, '0')}`;
}

// ─── Por cobrar y por pagar ──────────────────────────────────────────────────

/** Facturas de venta con saldo por cobrar. */
export async function documentosPorCobrar(db: Db, empresaId: number): Promise<DocumentoConSaldo[]> {
  const filas = await db
    .select({
      id: documentosVenta.id,
      folio: documentosVenta.folio,
      fecha: documentosVenta.fecha,
      fechaVencimiento: documentosVenta.fechaVencimiento,
      rut: documentosVenta.clienteRut,
      razonSocial: documentosVenta.clienteRazonSocial,
      total: documentosVenta.total,
      saldo: saldoVenta,
    })
    .from(documentosVenta)
    .where(and(eq(documentosVenta.empresaId, empresaId), eq(documentosVenta.tipo, 'factura'), eq(documentosVenta.estado, 'emitido'), gt(saldoVenta, 0)))
    .orderBy(asc(documentosVenta.fechaVencimiento), asc(documentosVenta.fecha), asc(documentosVenta.id))
    .limit(5000);
  return filas.map((f) => ({ ...f, rut: f.rut ?? '', razonSocial: f.razonSocial ?? 'Sin cliente' }));
}

/** Facturas de compra con saldo por pagar. */
export async function documentosPorPagar(db: Db, empresaId: number): Promise<DocumentoConSaldo[]> {
  return db
    .select({
      id: documentosCompra.id,
      folio: documentosCompra.folio,
      fecha: documentosCompra.fecha,
      fechaVencimiento: documentosCompra.fechaVencimiento,
      rut: documentosCompra.proveedorRut,
      razonSocial: documentosCompra.proveedorRazonSocial,
      total: documentosCompra.total,
      saldo: saldoCompra,
    })
    .from(documentosCompra)
    .where(and(eq(documentosCompra.empresaId, empresaId), eq(documentosCompra.tipo, 'factura'), eq(documentosCompra.estado, 'registrado'), gt(saldoCompra, 0)))
    .orderBy(asc(documentosCompra.fechaVencimiento), asc(documentosCompra.fecha), asc(documentosCompra.id))
    .limit(5000);
}

// ─── Estados financieros ─────────────────────────────────────────────────────

/** Saldo (debe − haber) de cada cuenta con movimientos entre dos fechas, en asientos vigentes. */
async function saldosDeCuentas(db: Db, empresaId: number, desde: string, hasta: string): Promise<CuentaConSaldo[]> {
  const filas = await db.execute<{ id: number; codigo: string; nombre: string; tipo: TipoCuenta; saldo: string }>(sql`
    select c.id, c.codigo, c.nombre, c.tipo, sum(l.debe - l.haber) as saldo
    from asiento_lineas l
    join asientos a on a.id = l.asiento_id
    join cuentas c on c.id = l.cuenta_id
    where l.empresa_id = ${empresaId} and a.estado = 'vigente' and a.fecha between ${desde} and ${hasta}
    group by c.id, c.codigo, c.nombre, c.tipo`);
  return filas.map((f) => ({ id: num(f.id), codigo: f.codigo, nombre: f.nombre, tipo: f.tipo, saldo: num(f.saldo) }));
}

async function gruposDelPlan(db: Db, empresaId: number) {
  return db.select({ codigo: cuentas.codigo, nombre: cuentas.nombre }).from(cuentas).where(and(eq(cuentas.empresaId, empresaId), eq(cuentas.imputable, false)));
}

/**
 * Estado de resultados de un período: ingresos, costo de ventas (la cuenta elegida en las
 * cuentas de integración), margen bruto, gastos y resultado.
 */
export async function estadoResultados(db: Db, empresaId: number, desde: string, hasta: string): Promise<EstadoResultados> {
  const saldos = (await saldosDeCuentas(db, empresaId, desde, hasta)).filter((c) => esCuentaDeResultado(c.tipo));
  const grupos = await gruposDelPlan(db, empresaId);
  const { cuentas: config } = await obtenerConfiguracion(db, empresaId);

  const ingresos = agruparCuentas(
    saldos.filter((c) => c.tipo === 'ganancia').map((c) => ({ codigo: c.codigo, nombre: c.nombre, monto: -c.saldo })),
    grupos,
    { codigo: '', nombre: 'Ingresos' },
  );
  const costoVentas = saldos.filter((c) => c.id === config.costoVentas).reduce((s, c) => s + c.saldo, 0);
  const gastos = agruparCuentas(
    saldos.filter((c) => c.tipo === 'perdida' && c.id !== config.costoVentas).map((c) => ({ codigo: c.codigo, nombre: c.nombre, monto: c.saldo })),
    grupos,
    { codigo: '', nombre: 'Gastos' },
  );
  const totalIngresos = ingresos.reduce((s, g) => s + g.total, 0);
  const totalGastos = gastos.reduce((s, g) => s + g.total, 0);
  const margenBruto = totalIngresos - costoVentas;
  return { desde, hasta, ingresos, totalIngresos, costoVentas, margenBruto, gastos, totalGastos, resultado: margenBruto - totalGastos };
}

/**
 * Balance general a una fecha: activo, pasivo y patrimonio con todo lo anterior, más el
 * resultado del año. Si años anteriores no tienen asiento de cierre, su resultado aparece
 * aparte para que el balance cuadre.
 */
export async function balanceGeneral(db: Db, empresaId: number, hasta: string): Promise<BalanceGeneral> {
  const inicioAnio = `${hasta.slice(0, 4)}-01-01`;
  const todo = await saldosDeCuentas(db, empresaId, '1900-01-01', hasta);
  const delAnio = await saldosDeCuentas(db, empresaId, inicioAnio, hasta);
  const grupos = await gruposDelPlan(db, empresaId);

  const resultadoEjercicio = -delAnio.filter((c) => esCuentaDeResultado(c.tipo)).reduce((s, c) => s + c.saldo, 0);
  const resultadoTotal = -todo.filter((c) => esCuentaDeResultado(c.tipo)).reduce((s, c) => s + c.saldo, 0);
  const resultadoAnteriorSinCerrar = resultadoTotal - resultadoEjercicio;

  const deTipo = (tipo: TipoCuenta, signo: 1 | -1) =>
    todo.filter((c) => c.tipo === tipo).map((c) => ({ codigo: c.codigo, nombre: c.nombre, monto: signo * c.saldo }));
  const activo = agruparCuentas(deTipo('activo', 1), grupos, { codigo: '1', nombre: 'Activo' });
  const pasivo = agruparCuentas(deTipo('pasivo', -1), grupos, { codigo: '2', nombre: 'Pasivo' });
  const patrimonio = agruparCuentas(deTipo('patrimonio', -1), grupos, { codigo: '3', nombre: 'Patrimonio' });
  const suma = (lista: { total: number }[]) => lista.reduce((s, g) => s + g.total, 0);
  const totalPatrimonio = suma(patrimonio) + resultadoEjercicio + resultadoAnteriorSinCerrar;
  return {
    hasta,
    activo,
    totalActivo: suma(activo),
    pasivo,
    totalPasivo: suma(pasivo),
    patrimonio,
    resultadoEjercicio,
    resultadoAnteriorSinCerrar,
    totalPatrimonio,
    totalPasivoPatrimonio: suma(pasivo) + totalPatrimonio,
  };
}

// ─── Tablero ─────────────────────────────────────────────────────────────────

/** Cifras del mes y saldos abiertos, para la página de inicio. */
export async function tablero(db: Db, empresaId: number, hoy: string) {
  const periodo = hoy.slice(0, 7);
  const { desde, hasta } = limitesPeriodo(periodo);
  const [ventas] = await db.execute<{ neto: string; documentos: string }>(sql`
    select coalesce(sum(case when tipo = 'nota_credito' then -(neto + exento) else neto + exento end), 0) as neto,
      count(*) filter (where tipo <> 'nota_credito') as documentos
    from documentos_venta
    where empresa_id = ${empresaId} and estado = 'emitido' and tipo in ('factura', 'boleta', 'nota_credito') and fecha between ${desde} and ${hasta}`);
  const [compras] = await db.execute<{ neto: string; documentos: string }>(sql`
    select coalesce(sum(case when tipo = 'nota_credito' then -(neto + exento) else neto + exento end), 0) as neto,
      count(*) filter (where tipo <> 'nota_credito') as documentos
    from documentos_compra
    where empresa_id = ${empresaId} and estado = 'registrado' and fecha between ${desde} and ${hasta}`);
  const resumirSaldos = (lista: DocumentoConSaldo[]) => ({
    total: lista.reduce((s, d) => s + d.saldo, 0),
    vencido: lista.filter((d) => d.fechaVencimiento && d.fechaVencimiento < hoy).reduce((s, d) => s + d.saldo, 0),
    documentos: lista.length,
  });
  return {
    periodo,
    ventasMes: { neto: num(ventas?.neto), documentos: num(ventas?.documentos) },
    comprasMes: { neto: num(compras?.neto), documentos: num(compras?.documentos) },
    porCobrar: resumirSaldos(await documentosPorCobrar(db, empresaId)),
    porPagar: resumirSaldos(await documentosPorPagar(db, empresaId)),
  };
}
