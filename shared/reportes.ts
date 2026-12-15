import { compararCodigos, type TipoCuenta } from './contabilidad.ts';

/**
 * Reportes: libros de compra y venta por mes, resumen de IVA, antigüedad de saldos por cobrar
 * y por pagar, estado de resultados y balance general. Son ayudas de gestión: no reemplazan
 * los registros que el SII lleva con los documentos electrónicos.
 */

// ─── Antigüedad de saldos ────────────────────────────────────────────────────

export const TRAMOS_ANTIGUEDAD = ['por_vencer', 'd1_30', 'd31_60', 'd61_90', 'mas_90'] as const;
export type TramoAntiguedad = (typeof TRAMOS_ANTIGUEDAD)[number];
export const NOMBRE_TRAMO: Record<TramoAntiguedad, string> = {
  por_vencer: 'Por vencer',
  d1_30: '1 a 30 días',
  d31_60: '31 a 60 días',
  d61_90: '61 a 90 días',
  mas_90: 'Más de 90 días',
};

/** Días de atraso de un documento a una fecha; 0 si aún no vence o no tiene vencimiento. */
export function diasDeAtraso(vencimiento: string | null, hoy: string): number {
  if (!vencimiento || vencimiento >= hoy) return 0;
  return Math.round((Date.parse(hoy) - Date.parse(vencimiento)) / 86_400_000);
}

export function tramoDe(dias: number): TramoAntiguedad {
  if (dias <= 0) return 'por_vencer';
  if (dias <= 30) return 'd1_30';
  if (dias <= 60) return 'd31_60';
  if (dias <= 90) return 'd61_90';
  return 'mas_90';
}

export interface DocumentoConSaldo {
  id: number;
  folio: number;
  fecha: string;
  fechaVencimiento: string | null;
  rut: string;
  razonSocial: string;
  total: number;
  saldo: number;
}

export interface FilaAntiguedad extends Record<TramoAntiguedad, number> {
  rut: string;
  razonSocial: string;
  documentos: number;
  total: number;
}

/** Agrupa los saldos por RUT y los reparte en tramos según los días de atraso. */
export function antiguedadDeSaldos(documentos: DocumentoConSaldo[], hoy: string) {
  const porRut = new Map<string, FilaAntiguedad>();
  const totales: FilaAntiguedad = { rut: '', razonSocial: 'Total', documentos: 0, total: 0, por_vencer: 0, d1_30: 0, d31_60: 0, d61_90: 0, mas_90: 0 };
  for (const d of documentos) {
    let fila = porRut.get(d.rut);
    if (!fila) {
      fila = { rut: d.rut, razonSocial: d.razonSocial, documentos: 0, total: 0, por_vencer: 0, d1_30: 0, d31_60: 0, d61_90: 0, mas_90: 0 };
      porRut.set(d.rut, fila);
    }
    const tramo = tramoDe(diasDeAtraso(d.fechaVencimiento, hoy));
    for (const f of [fila, totales]) {
      f.documentos += 1;
      f.total += d.saldo;
      f[tramo] += d.saldo;
    }
  }
  const filas = [...porRut.values()].sort((a, b) => b.total - a.total || a.razonSocial.localeCompare(b.razonSocial, 'es'));
  return { filas, totales };
}

// ─── IVA ─────────────────────────────────────────────────────────────────────

export interface MesIva {
  periodo: string;
  /** IVA de facturas y boletas, menos el de las notas de crédito emitidas. */
  debito: number;
  /** IVA de las facturas de proveedores, menos el de sus notas de crédito. */
  credito: number;
  /** Remanente de crédito que viene del mes anterior. */
  remanenteAnterior: number;
  /** Lo que queda por pagar este mes (0 si el crédito alcanza). */
  aPagar: number;
  /** Crédito que pasa al mes siguiente. */
  remanente: number;
}

/**
 * Calcula mes a mes el IVA a pagar con remanente de crédito arrastrado. Es una estimación:
 * no reajusta el remanente por UTM ni incluye PPM, retenciones ni otros impuestos del F29.
 */
export function calcularIvaMensual(meses: { periodo: string; debito: number; credito: number }[], remanenteInicial = 0): MesIva[] {
  let remanente = remanenteInicial;
  return meses.map((m) => {
    const neto = m.debito - m.credito - remanente;
    const fila: MesIva = {
      periodo: m.periodo,
      debito: m.debito,
      credito: m.credito,
      remanenteAnterior: remanente,
      aPagar: Math.max(neto, 0),
      remanente: Math.max(-neto, 0),
    };
    remanente = fila.remanente;
    return fila;
  });
}

// ─── Estados financieros ─────────────────────────────────────────────────────

export interface CuentaConSaldo {
  id: number;
  codigo: string;
  nombre: string;
  tipo: TipoCuenta;
  /** Debe menos haber. */
  saldo: number;
}

export interface GrupoCuentas {
  codigo: string;
  nombre: string;
  cuentas: { codigo: string; nombre: string; monto: number }[];
  total: number;
}

/**
 * Agrupa cuentas bajo su cuenta de grupo más cercana (por ejemplo 1.1 Activo circulante).
 * El monto ya viene con el signo que corresponde mostrar.
 */
export function agruparCuentas(
  cuentas: { codigo: string; nombre: string; monto: number }[],
  grupos: { codigo: string; nombre: string }[],
  grupoPorDefecto: { codigo: string; nombre: string },
): GrupoCuentas[] {
  const porCodigo = new Map<string, GrupoCuentas>();
  for (const c of cuentas) {
    if (c.monto === 0) continue;
    // El grupo es el código más largo que sea prefijo por segmentos y no la raíz (nivel 1).
    let elegido: { codigo: string; nombre: string } | null = null;
    for (const g of grupos) {
      if (!g.codigo.includes('.') || !c.codigo.startsWith(`${g.codigo}.`)) continue;
      if (!elegido || g.codigo.length > elegido.codigo.length) elegido = g;
    }
    elegido ??= grupoPorDefecto;
    let grupo = porCodigo.get(elegido.codigo);
    if (!grupo) {
      grupo = { codigo: elegido.codigo, nombre: elegido.nombre, cuentas: [], total: 0 };
      porCodigo.set(elegido.codigo, grupo);
    }
    grupo.cuentas.push({ codigo: c.codigo, nombre: c.nombre, monto: c.monto });
    grupo.total += c.monto;
  }
  const lista = [...porCodigo.values()].sort((a, b) => compararCodigos(a.codigo, b.codigo));
  for (const g of lista) g.cuentas.sort((a, b) => compararCodigos(a.codigo, b.codigo));
  return lista;
}

export interface EstadoResultados {
  desde: string;
  hasta: string;
  ingresos: GrupoCuentas[];
  totalIngresos: number;
  costoVentas: number;
  margenBruto: number;
  gastos: GrupoCuentas[];
  totalGastos: number;
  /** Positivo es utilidad. */
  resultado: number;
}

export interface BalanceGeneral {
  hasta: string;
  activo: GrupoCuentas[];
  totalActivo: number;
  pasivo: GrupoCuentas[];
  totalPasivo: number;
  patrimonio: GrupoCuentas[];
  /** Resultado desde el 1 de enero del año de la fecha de corte. */
  resultadoEjercicio: number;
  /** Resultado de años anteriores que no se ha llevado a patrimonio con el asiento de cierre. */
  resultadoAnteriorSinCerrar: number;
  totalPatrimonio: number;
  totalPasivoPatrimonio: number;
}
