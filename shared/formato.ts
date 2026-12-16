/** Formatos chilenos para mostrar datos en pantalla. */

export const ZONA_HORARIA = 'America/Santiago';

const pesos = new Intl.NumberFormat('es-CL', {
  style: 'currency',
  currency: 'CLP',
  maximumFractionDigits: 0,
});

/** formatearPesos(1234567) → "$1.234.567" */
export function formatearPesos(monto: number): string {
  return pesos.format(monto);
}

const partesFecha = new Intl.DateTimeFormat('es-CL', {
  timeZone: ZONA_HORARIA,
  day: '2-digit',
  month: '2-digit',
  year: 'numeric',
});

/** Fecha en dd-mm-aaaa, según la hora de Chile. */
export function formatearFecha(fecha: Date | string): string {
  const valor = typeof fecha === 'string' ? new Date(fecha) : fecha;
  const partes = Object.fromEntries(partesFecha.formatToParts(valor).map((p) => [p.type, p.value]));
  return `${partes.day}-${partes.month}-${partes.year}`;
}

/** Fecha guardada como "aaaa-mm-dd" (sin hora) en dd-mm-aaaa. No pasa por zonas horarias. */
export function formatearDia(dia: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(dia);
  return m ? `${m[3]}-${m[2]}-${m[1]}` : dia;
}

/** Hoy en Chile como "aaaa-mm-dd". */
export function hoyIso(): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: ZONA_HORARIA }).format(new Date());
}

/** Suma días a una fecha "aaaa-mm-dd". */
export function sumarDias(dia: string, dias: number): string {
  const d = new Date(`${dia}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + dias);
  return d.toISOString().slice(0, 10);
}

/** Cantidad con hasta 3 decimales, en formato chileno: 1.234,5 */
export function formatearCantidad(cantidad: number): string {
  return new Intl.NumberFormat('es-CL', { maximumFractionDigits: 3 }).format(cantidad);
}

/** True si el texto es una fecha real en formato aaaa-mm-dd. */
export function esFechaIso(valor: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(valor)) return false;
  const fecha = new Date(`${valor}T00:00:00Z`);
  return !Number.isNaN(fecha.getTime()) && fecha.toISOString().startsWith(valor);
}
