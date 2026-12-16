import type { Response } from 'express';
import writeXlsxFile, { type Row } from 'write-excel-file/node';
import { readSheet } from 'read-excel-file/node';

/** Filas máximas que se aceptan en una importación, para no bloquear el servidor. */
export const FILAS_MAXIMAS = 5000;

/** Un .xlsx es un ZIP: empieza con "PK\x03\x04". */
export function esXlsx(buffer: Buffer): boolean {
  return buffer.length > 4 && buffer[0] === 0x50 && buffer[1] === 0x4b && buffer[2] === 0x03 && buffer[3] === 0x04;
}

export class ErrorExcel extends Error {}

/** Lee la primera hoja de un .xlsx como filas de celdas. */
export async function leerHoja(buffer: Buffer): Promise<unknown[][]> {
  if (!esXlsx(buffer)) throw new ErrorExcel('El archivo no es un Excel (.xlsx). Si está en .xls o .csv, guárdalo como .xlsx.');
  let filas: unknown[][];
  try {
    filas = (await readSheet(buffer)) as unknown[][];
  } catch {
    throw new ErrorExcel('No se pudo leer el Excel. Revisa que el archivo no esté dañado.');
  }
  if (filas.length > FILAS_MAXIMAS + 1) {
    throw new ErrorExcel(`El Excel tiene más de ${FILAS_MAXIMAS} filas. Divídelo en partes.`);
  }
  return filas;
}

export interface ColumnaExcel {
  titulo: string;
  ancho?: number;
  /** Formato de número de Excel, por ejemplo '#,##0' para pesos. */
  formato?: string;
}

type Celda = string | number | boolean | Date | null;

/** Arma un .xlsx con encabezados en negrita y una fila por elemento. */
export async function crearXlsx(hoja: string, columnas: ColumnaExcel[], filas: Celda[][]): Promise<Buffer> {
  const encabezado = columnas.map((c) => ({ value: c.titulo, fontWeight: 'bold' as const }));
  const cuerpo = filas.map((fila) =>
    fila.map((valor, i) => {
      if (valor === null || valor === undefined) return null;
      const formato = columnas[i]?.formato;
      return formato && typeof valor === 'number' ? { value: valor, format: formato } : { value: valor };
    }),
  );
  const archivo = writeXlsxFile([encabezado, ...cuerpo] as Row[], {
    sheet: hoja.slice(0, 31),
    columns: columnas.map((c) => ({ width: c.ancho ?? 16 })),
  });
  return (await (archivo as unknown as { toBuffer(): Promise<Buffer> }).toBuffer()) as Buffer;
}

export const TIPO_XLSX = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

/** Envía un .xlsx como descarga. */
export function enviarXlsx(res: Response, nombreArchivo: string, buffer: Buffer) {
  res.setHeader('Content-Type', TIPO_XLSX);
  res.setHeader('Content-Length', String(buffer.length));
  res.setHeader('Cache-Control', 'private, no-store');
  res.attachment(nombreArchivo);
  res.send(buffer);
}

/** Fecha de hoy en Chile como aaaa-mm-dd, para el nombre de los archivos. */
export function hoyEnChile(): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Santiago' }).format(new Date());
}
