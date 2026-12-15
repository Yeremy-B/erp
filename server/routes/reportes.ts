import { Router, type Request, type Response } from 'express';
import { obtenerDb } from '../db/index.ts';
import { crearXlsx, enviarXlsx } from '../services/excel.ts';
import {
  balanceGeneral,
  documentosPorCobrar,
  documentosPorPagar,
  estadoResultados,
  libroCompras,
  libroVentas,
  resumenIva,
  tablero,
  type FilaLibro,
} from '../services/reportes.ts';
import { esFechaIso, formatearDia, hoyIso } from '../../shared/formato.ts';
import { formatearRut } from '../../shared/rut.ts';
import { nombrePeriodo, periodoSchema } from '../../shared/contabilidad.ts';
import { NOMBRE_DOCUMENTO_VENTA, type TipoDocumentoVenta } from '../../shared/ventas.ts';
import { NOMBRE_DOCUMENTO_COMPRA, type TipoDocumentoCompra } from '../../shared/compras.ts';
import {
  NOMBRE_TRAMO,
  TRAMOS_ANTIGUEDAD,
  antiguedadDeSaldos,
  diasDeAtraso,
  type BalanceGeneral,
  type DocumentoConSaldo,
  type EstadoResultados,
  type GrupoCuentas,
} from '../../shared/reportes.ts';

/**
 * Reportes de la empresa activa. Libros de compra y venta, por cobrar y por pagar los ven
 * todos los roles; IVA, estado de resultados y balance general, administración y contabilidad.
 */
export const rutasReportes = Router();

function texto(valor: unknown): string | undefined {
  return typeof valor === 'string' && valor.trim() ? valor.trim().slice(0, 100) : undefined;
}

function esContable(req: Request, res: Response): boolean {
  if (req.rol === 'administrador' || req.rol === 'contabilidad') return true;
  res.status(403).json({ error: 'Este reporte es para administración y contabilidad' });
  return false;
}

/** Mes de la consulta; sin mes, el actual. */
function periodoDe(req: Request, res: Response): string | null {
  const periodo = texto(req.query.periodo) ?? hoyIso().slice(0, 7);
  if (!periodoSchema.safeParse(periodo).success) {
    res.status(400).json({ error: 'El mes no es válido' });
    return null;
  }
  return periodo;
}

function anioDe(req: Request, res: Response): number | null {
  const anio = Number(texto(req.query.anio) ?? hoyIso().slice(0, 4));
  if (!Number.isInteger(anio) || anio < 1900 || anio > 2200) {
    res.status(400).json({ error: 'El año no es válido' });
    return null;
  }
  return anio;
}

function fechaDe(req: Request, res: Response, nombre: string, porDefecto: string): string | null {
  const valor = texto(req.query[nombre]) ?? porDefecto;
  if (!esFechaIso(valor)) {
    res.status(400).json({ error: `La fecha ${nombre} no es válida` });
    return null;
  }
  return valor;
}

const PESOS = '#,##0';

// ─── Tablero ─────────────────────────────────────────────────────────────────

rutasReportes.get('/tablero', async (req, res) => {
  res.json(await tablero(obtenerDb(), req.empresaId!, hoyIso()));
});

// ─── Libros de compra y venta ────────────────────────────────────────────────

const COLUMNAS_LIBRO = (tercero: string) => [
  { titulo: 'Tipo', ancho: 26 },
  { titulo: 'Folio', ancho: 10 },
  { titulo: 'Fecha', ancho: 12 },
  { titulo: 'RUT', ancho: 14 },
  { titulo: tercero, ancho: 36 },
  { titulo: 'Exento', ancho: 14, formato: PESOS },
  { titulo: 'Neto', ancho: 14, formato: PESOS },
  { titulo: 'IVA', ancho: 14, formato: PESOS },
  { titulo: 'Total', ancho: 14, formato: PESOS },
];

function filasLibro(documentos: FilaLibro[], totales: { exento: number; neto: number; iva: number; total: number }, nombreTipo: (t: string) => string) {
  return [
    ...documentos.map((d) => [nombreTipo(d.tipo), d.folio, formatearDia(d.fecha), d.rut ? formatearRut(d.rut) : '', d.razonSocial, d.exento, d.neto, d.iva, d.total]),
    ['Totales', null, null, null, `${documentos.length} documentos`, totales.exento, totales.neto, totales.iva, totales.total],
  ];
}

rutasReportes.get('/libro-ventas', async (req, res) => {
  const periodo = periodoDe(req, res);
  if (periodo) res.json(await libroVentas(obtenerDb(), req.empresaId!, periodo));
});

rutasReportes.get('/libro-ventas/exportar', async (req, res) => {
  const periodo = periodoDe(req, res);
  if (!periodo) return;
  const libro = await libroVentas(obtenerDb(), req.empresaId!, periodo);
  const filas = filasLibro(libro.documentos, libro.totales, (t) => NOMBRE_DOCUMENTO_VENTA[t as TipoDocumentoVenta] ?? t);
  enviarXlsx(res, `libro-ventas-${periodo}.xlsx`, await crearXlsx(`Ventas ${nombrePeriodo(periodo)}`, COLUMNAS_LIBRO('Cliente'), filas));
});

rutasReportes.get('/libro-compras', async (req, res) => {
  const periodo = periodoDe(req, res);
  if (periodo) res.json(await libroCompras(obtenerDb(), req.empresaId!, periodo));
});

rutasReportes.get('/libro-compras/exportar', async (req, res) => {
  const periodo = periodoDe(req, res);
  if (!periodo) return;
  const libro = await libroCompras(obtenerDb(), req.empresaId!, periodo);
  const filas = filasLibro(libro.documentos, libro.totales, (t) => NOMBRE_DOCUMENTO_COMPRA[t as TipoDocumentoCompra] ?? t);
  enviarXlsx(res, `libro-compras-${periodo}.xlsx`, await crearXlsx(`Compras ${nombrePeriodo(periodo)}`, COLUMNAS_LIBRO('Proveedor'), filas));
});

// ─── Por cobrar y por pagar ──────────────────────────────────────────────────

async function antiguedad(req: Request, que: 'cobrar' | 'pagar') {
  const hoy = hoyIso();
  const documentos = await (que === 'cobrar' ? documentosPorCobrar : documentosPorPagar)(obtenerDb(), req.empresaId!);
  return { hoy, documentos, ...antiguedadDeSaldos(documentos, hoy) };
}

async function exportarAntiguedad(req: Request, res: Response, que: 'cobrar' | 'pagar') {
  const { hoy, documentos, filas, totales } = await antiguedad(req, que);
  const tercero = que === 'cobrar' ? 'Cliente' : 'Proveedor';
  // Una hoja por cliente o proveedor con sus tramos, y el detalle por documento debajo.
  const columnas = [
    { titulo: 'RUT', ancho: 14 },
    { titulo: tercero, ancho: 36 },
    { titulo: 'Documentos', ancho: 11, formato: '0' },
    ...TRAMOS_ANTIGUEDAD.map((t) => ({ titulo: NOMBRE_TRAMO[t], ancho: 14, formato: PESOS })),
    { titulo: 'Total', ancho: 14, formato: PESOS },
  ];
  const cuerpo: (string | number | null)[][] = [
    ...filas.map((f) => [f.rut ? formatearRut(f.rut) : '', f.razonSocial, f.documentos, ...TRAMOS_ANTIGUEDAD.map((t) => f[t]), f.total]),
    ['Total', null, totales.documentos, ...TRAMOS_ANTIGUEDAD.map((t) => totales[t]), totales.total],
    [],
    ['RUT', tercero, 'Folio', 'Fecha', 'Vence', 'Días de atraso', 'Total', 'Saldo'],
    ...documentos.map((d: DocumentoConSaldo) => [
      d.rut ? formatearRut(d.rut) : '',
      d.razonSocial,
      d.folio,
      formatearDia(d.fecha),
      d.fechaVencimiento ? formatearDia(d.fechaVencimiento) : '',
      diasDeAtraso(d.fechaVencimiento, hoy),
      d.total,
      d.saldo,
    ]),
  ];
  enviarXlsx(res, `por-${que}-${hoy}.xlsx`, await crearXlsx(que === 'cobrar' ? 'Por cobrar' : 'Por pagar', columnas, cuerpo));
}

rutasReportes.get('/por-cobrar', async (req, res) => {
  res.json(await antiguedad(req, 'cobrar'));
});
rutasReportes.get('/por-cobrar/exportar', async (req, res) => {
  await exportarAntiguedad(req, res, 'cobrar');
});
rutasReportes.get('/por-pagar', async (req, res) => {
  res.json(await antiguedad(req, 'pagar'));
});
rutasReportes.get('/por-pagar/exportar', async (req, res) => {
  await exportarAntiguedad(req, res, 'pagar');
});

// ─── IVA ─────────────────────────────────────────────────────────────────────

async function ivaDe(req: Request, res: Response) {
  if (!esContable(req, res)) return null;
  const anio = anioDe(req, res);
  if (!anio) return null;
  const hoy = hoyIso();
  const hasta = anio < Number(hoy.slice(0, 4)) ? `${anio}-12` : hoy.slice(0, 7);
  return resumenIva(obtenerDb(), req.empresaId!, anio, hasta);
}

rutasReportes.get('/iva', async (req, res) => {
  const iva = await ivaDe(req, res);
  if (iva) res.json(iva);
});

rutasReportes.get('/iva/exportar', async (req, res) => {
  const iva = await ivaDe(req, res);
  if (!iva) return;
  const columnas = [
    { titulo: 'Mes', ancho: 18 },
    { titulo: 'IVA débito', ancho: 14, formato: PESOS },
    { titulo: 'IVA crédito', ancho: 14, formato: PESOS },
    { titulo: 'Remanente anterior', ancho: 18, formato: PESOS },
    { titulo: 'IVA a pagar', ancho: 14, formato: PESOS },
    { titulo: 'Remanente para el mes siguiente', ancho: 30, formato: PESOS },
  ];
  const filas: (string | number | null)[][] = iva.meses.map((m) => [nombrePeriodo(m.periodo), m.debito, m.credito, m.remanenteAnterior, m.aPagar, m.remanente]);
  filas.push(['Total', iva.meses.reduce((s, m) => s + m.debito, 0), iva.meses.reduce((s, m) => s + m.credito, 0), null, iva.meses.reduce((s, m) => s + m.aPagar, 0), null]);
  filas.push([]);
  filas.push(['Estimación sin reajuste del remanente, PPM ni retenciones. El F29 se declara en el SII.']);
  enviarXlsx(res, `iva-${iva.anio}.xlsx`, await crearXlsx(`IVA ${iva.anio}`, columnas, filas));
});

// ─── Estado de resultados ────────────────────────────────────────────────────

async function resultadosDe(req: Request, res: Response): Promise<EstadoResultados | null> {
  if (!esContable(req, res)) return null;
  const hoy = hoyIso();
  const desde = fechaDe(req, res, 'desde', `${hoy.slice(0, 4)}-01-01`);
  if (!desde) return null;
  const hasta = fechaDe(req, res, 'hasta', `${hoy.slice(0, 4)}-12-31`);
  if (!hasta) return null;
  if (desde > hasta) {
    res.status(400).json({ error: 'La fecha desde es posterior a la fecha hasta' });
    return null;
  }
  return estadoResultados(obtenerDb(), req.empresaId!, desde, hasta);
}

function filasDeGrupos(grupos: GrupoCuentas[]): (string | number | null)[][] {
  const filas: (string | number | null)[][] = [];
  for (const g of grupos) {
    filas.push([g.codigo, g.nombre, null]);
    for (const c of g.cuentas) filas.push([c.codigo, `   ${c.nombre}`, c.monto]);
    filas.push([null, `Total ${g.nombre.toLowerCase()}`, g.total]);
  }
  return filas;
}

const COLUMNAS_ESTADO = [
  { titulo: 'Código', ancho: 12 },
  { titulo: 'Cuenta', ancho: 44 },
  { titulo: 'Monto', ancho: 16, formato: PESOS },
];

rutasReportes.get('/resultados', async (req, res) => {
  const r = await resultadosDe(req, res);
  if (r) res.json(r);
});

rutasReportes.get('/resultados/exportar', async (req, res) => {
  const r = await resultadosDe(req, res);
  if (!r) return;
  const filas = [
    [null, `Del ${formatearDia(r.desde)} al ${formatearDia(r.hasta)}`, null],
    [],
    [null, 'INGRESOS', null],
    ...filasDeGrupos(r.ingresos),
    [null, 'Total ingresos', r.totalIngresos],
    [null, 'Costo de ventas', -r.costoVentas],
    [null, 'MARGEN BRUTO', r.margenBruto],
    [],
    [null, 'GASTOS', null],
    ...filasDeGrupos(r.gastos),
    [null, 'Total gastos', -r.totalGastos],
    [],
    [null, r.resultado >= 0 ? 'UTILIDAD DEL PERÍODO' : 'PÉRDIDA DEL PERÍODO', r.resultado],
  ];
  enviarXlsx(res, `estado-resultados-${r.desde}-${r.hasta}.xlsx`, await crearXlsx('Estado de resultados', COLUMNAS_ESTADO, filas));
});

// ─── Balance general ─────────────────────────────────────────────────────────

async function balanceDe(req: Request, res: Response): Promise<BalanceGeneral | null> {
  if (!esContable(req, res)) return null;
  const hasta = fechaDe(req, res, 'hasta', hoyIso());
  if (!hasta) return null;
  return balanceGeneral(obtenerDb(), req.empresaId!, hasta);
}

rutasReportes.get('/balance-general', async (req, res) => {
  const b = await balanceDe(req, res);
  if (b) res.json(b);
});

rutasReportes.get('/balance-general/exportar', async (req, res) => {
  const b = await balanceDe(req, res);
  if (!b) return;
  const filas = [
    [null, `Al ${formatearDia(b.hasta)}`, null],
    [],
    [null, 'ACTIVO', null],
    ...filasDeGrupos(b.activo),
    [null, 'TOTAL ACTIVO', b.totalActivo],
    [],
    [null, 'PASIVO', null],
    ...filasDeGrupos(b.pasivo),
    [null, 'Total pasivo', b.totalPasivo],
    [],
    [null, 'PATRIMONIO', null],
    ...filasDeGrupos(b.patrimonio),
    ...(b.resultadoAnteriorSinCerrar ? [[null, 'Resultado de años anteriores sin cierre', b.resultadoAnteriorSinCerrar]] : []),
    [null, 'Resultado del ejercicio', b.resultadoEjercicio],
    [null, 'Total patrimonio', b.totalPatrimonio],
    [],
    [null, 'TOTAL PASIVO Y PATRIMONIO', b.totalPasivoPatrimonio],
  ];
  enviarXlsx(res, `balance-general-${b.hasta}.xlsx`, await crearXlsx('Balance general', COLUMNAS_ESTADO, filas));
});
