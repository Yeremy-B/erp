/**
 * Lectura de celdas de Excel escritas a mano. Cada función devuelve null cuando
 * el valor no se puede interpretar, para que la importación diga en qué fila falló.
 */

/** Quita tildes, espacios de los extremos y pasa a minúsculas. */
export function simplificar(texto: string): string {
  return texto
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .trim()
    .toLowerCase();
}

/** Texto de una celda, recortado. Los números se pasan a texto sin decimales sobrantes. */
export function textoDeCelda(valor: unknown): string {
  if (valor === null || valor === undefined) return '';
  if (typeof valor === 'number') return Number.isFinite(valor) ? String(valor) : '';
  if (typeof valor === 'boolean') return valor ? 'Sí' : 'No';
  if (valor instanceof Date) return valor.toISOString().slice(0, 10);
  return String(valor).trim();
}

/** "Sí"/"No". Vacío usa el valor por defecto. */
export function parsearSiNo(valor: unknown, porDefecto: boolean): boolean | null {
  if (valor === null || valor === undefined || valor === '') return porDefecto;
  if (typeof valor === 'boolean') return valor;
  if (typeof valor === 'number') return valor === 1 ? true : valor === 0 ? false : null;
  const t = simplificar(String(valor));
  if (t === '') return porDefecto;
  if (['si', 's', 'x', 'true', 'verdadero', '1'].includes(t)) return true;
  if (['no', 'n', 'false', 'falso', '0'].includes(t)) return false;
  return null;
}

/**
 * Pesos enteros: número o texto como "1.234.567" o "$ 1.234.567". Vacío es 0.
 * No acepta decimales ni negativos, porque en Chile los montos van en pesos enteros.
 */
export function parsearMonto(valor: unknown): number | null {
  if (valor === null || valor === undefined || valor === '') return 0;
  let n: number;
  if (typeof valor === 'number') {
    n = valor;
  } else if (typeof valor === 'string') {
    const limpio = valor.replace(/[$\s]/g, '');
    if (limpio === '') return 0;
    if (!/^\d{1,3}(\.\d{3})+$|^\d+$/.test(limpio)) return null;
    n = Number(limpio.replace(/\./g, ''));
  } else {
    return null;
  }
  if (!Number.isSafeInteger(n) || n < 0) return null;
  return n;
}

/** Entero no negativo (por ejemplo días de plazo). Vacío es 0. */
export function parsearEntero(valor: unknown): number | null {
  if (valor === null || valor === undefined || valor === '') return 0;
  const n = typeof valor === 'number' ? valor : /^\s*\d+\s*$/.test(String(valor)) ? Number(valor) : NaN;
  return Number.isSafeInteger(n) && n >= 0 ? n : null;
}

/**
 * Busca la fila de encabezados y devuelve en qué columna está cada campo.
 * Los nombres se comparan sin tildes ni mayúsculas, y cada campo acepta sinónimos.
 */
export function ubicarColumnas<C extends string>(
  encabezados: unknown[],
  campos: Record<C, string[]>,
): { columnas: Record<C, number>; faltan: C[] } {
  const nombres = encabezados.map((e) => simplificar(textoDeCelda(e)));
  const columnas = {} as Record<C, number>;
  const faltan: C[] = [];
  for (const campo of Object.keys(campos) as C[]) {
    const idx = nombres.findIndex((n) => campos[campo].includes(n));
    columnas[campo] = idx;
    if (idx === -1) faltan.push(campo);
  }
  return { columnas, faltan };
}

/**
 * Cantidad positiva con hasta 3 decimales. Acepta número o texto chileno ("1.234,5" o "1,5").
 * Devuelve null si no se entiende, es cero o negativa, o trae más decimales.
 */
export function parsearCantidad(valor: unknown): number | null {
  let n: number;
  if (typeof valor === 'number') {
    n = valor;
  } else if (typeof valor === 'string') {
    const limpio = valor.replace(/\s/g, '');
    if (!/^\d{1,3}(\.\d{3})*(,\d+)?$|^\d+([.,]\d+)?$/.test(limpio)) return null;
    // Con coma decimal, los puntos son de miles. Sin coma, un punto es decimal.
    n = limpio.includes(',') ? Number(limpio.replace(/\./g, '').replace(',', '.')) : Number(limpio);
    if (/^\d{1,3}(\.\d{3})+$/.test(limpio)) n = Number(limpio.replace(/\./g, ''));
  } else {
    return null;
  }
  if (!Number.isFinite(n) || n <= 0) return null;
  const mil = Math.round(n * 1000);
  return Math.abs(mil - n * 1000) < 1e-6 ? mil / 1000 : null;
}

function fechaIso(anio: number, mes: number, dia: number): string | null {
  if (anio < 1900 || anio > 2200) return null;
  const d = new Date(Date.UTC(anio, mes - 1, dia));
  if (d.getUTCFullYear() !== anio || d.getUTCMonth() !== mes - 1 || d.getUTCDate() !== dia) return null;
  return `${String(anio).padStart(4, '0')}-${String(mes).padStart(2, '0')}-${String(dia).padStart(2, '0')}`;
}

/**
 * Fecha a "aaaa-mm-dd". Acepta celdas de fecha, "dd-mm-aaaa", "dd/mm/aaaa", "aaaa-mm-dd"
 * y el número de serie con que Excel guarda las fechas. Devuelve null si no es una fecha real.
 */
export function parsearFecha(valor: unknown): string | null {
  if (valor instanceof Date && !Number.isNaN(valor.getTime())) {
    // Excel no guarda zona horaria; la librería entrega la fecha a medianoche UTC.
    return fechaIso(valor.getUTCFullYear(), valor.getUTCMonth() + 1, valor.getUTCDate());
  }
  if (typeof valor === 'number' && Number.isInteger(valor) && valor > 20000 && valor < 120000) {
    const d = new Date(Date.UTC(1899, 11, 30) + valor * 86400000);
    return fechaIso(d.getUTCFullYear(), d.getUTCMonth() + 1, d.getUTCDate());
  }
  if (typeof valor === 'string') {
    const t = valor.trim();
    let m = /^(\d{1,2})[-/.](\d{1,2})[-/.](\d{4})$/.exec(t);
    if (m) return fechaIso(Number(m[3]), Number(m[2]), Number(m[1]));
    m = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(t);
    if (m) return fechaIso(Number(m[1]), Number(m[2]), Number(m[3]));
  }
  return null;
}
