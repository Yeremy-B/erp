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
