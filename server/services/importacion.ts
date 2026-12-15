import type { NextFunction, Request, Response } from 'express';
import multer from 'multer';
import { ubicarColumnas } from '../../shared/celdas.ts';
import { ErrorExcel, leerHoja } from './excel.ts';

/** Errores que se devuelven como máximo, para no inundar la pantalla. */
export const ERRORES_MAXIMOS = 50;

export interface ErrorDeFila {
  /** Número de fila tal como se ve en Excel (la de encabezados es la 1). */
  fila: number;
  error: string;
}

export interface CampoImportacion {
  /** Nombres aceptados para la columna, ya sin tildes y en minúsculas. */
  titulos: string[];
  obligatorio: boolean;
}

export interface DefinicionImportacion<C extends string, T> {
  campos: Record<C, CampoImportacion>;
  /** Interpreta una fila. `celda` da el valor de una columna, o undefined si el Excel no la trae. */
  leerFila(celda: (campo: C) => unknown): { dato: T } | { error: string };
  /** Clave que no se puede repetir dentro del archivo (código, RUT...). Sin ella, no se revisan repetidos. */
  clave?(dato: T): string;
  /** Cómo se llama la clave en los mensajes ("el código", "el RUT"). */
  nombreClave: string;
}

export type ResultadoLectura<T> =
  | { ok: true; filas: { fila: number; dato: T }[]; errores: ErrorDeFila[]; columnas: string[] }
  | { ok: false; error: string };

function filaVacia(fila: unknown[]): boolean {
  return fila.every((c) => c === null || c === undefined || (typeof c === 'string' && c.trim() === ''));
}

/**
 * Lee un Excel con una fila de encabezados y valida cada fila.
 * Junta todos los errores (hasta ERRORES_MAXIMOS) para que la persona los corrija de una vez.
 */
export async function leerImportacion<C extends string, T>(
  buffer: Buffer,
  def: DefinicionImportacion<C, T>,
): Promise<ResultadoLectura<T>> {
  let hoja: unknown[][];
  try {
    hoja = await leerHoja(buffer);
  } catch (e) {
    if (e instanceof ErrorExcel) return { ok: false, error: e.message };
    throw e;
  }

  // Los encabezados pueden no estar en la primera fila (a veces hay un título arriba).
  const titulos = Object.fromEntries(Object.entries(def.campos).map(([k, v]) => [k, (v as CampoImportacion).titulos])) as Record<C, string[]>;
  const obligatorios = (Object.keys(def.campos) as C[]).filter((c) => def.campos[c].obligatorio);
  let inicio = -1;
  let columnas: Record<C, number> | null = null;
  for (let i = 0; i < Math.min(hoja.length, 10); i++) {
    const ubicadas = ubicarColumnas(hoja[i] ?? [], titulos);
    if (obligatorios.every((c) => !ubicadas.faltan.includes(c))) {
      inicio = i;
      columnas = ubicadas.columnas;
      break;
    }
  }
  if (!columnas) {
    const nombres = obligatorios.map((c) => def.campos[c].titulos[0]).join(', ');
    return { ok: false, error: `No encontré las columnas obligatorias (${nombres}). Usa la plantilla como guía.` };
  }
  const cols = columnas;

  const filas: { fila: number; dato: T }[] = [];
  const errores: ErrorDeFila[] = [];
  const vistas = new Map<string, number>();
  let totalErrores = 0;
  const agregarError = (e: ErrorDeFila) => {
    totalErrores++;
    if (errores.length < ERRORES_MAXIMOS) errores.push(e);
  };

  for (let i = inicio + 1; i < hoja.length; i++) {
    const fila = hoja[i] ?? [];
    if (filaVacia(fila)) continue;
    const numero = i + 1;
    const leida = def.leerFila((campo) => (cols[campo] >= 0 ? fila[cols[campo]] : undefined));
    if ('error' in leida) {
      agregarError({ fila: numero, error: leida.error });
      continue;
    }
    if (def.clave) {
      const clave = def.clave(leida.dato);
      const anterior = vistas.get(clave);
      if (anterior !== undefined) {
        agregarError({ fila: numero, error: `${def.nombreClave} ${clave} ya viene en la fila ${anterior}` });
        continue;
      }
      vistas.set(clave, numero);
    }
    filas.push({ fila: numero, dato: leida.dato });
  }

  if (totalErrores > errores.length) {
    errores.push({ fila: 0, error: `Y ${totalErrores - errores.length} errores más` });
  }
  if (filas.length === 0 && errores.length === 0) {
    return { ok: false, error: 'El Excel no tiene filas con datos debajo de los encabezados.' };
  }
  const columnasEncontradas = (Object.keys(cols) as C[]).filter((c) => cols[c] >= 0);
  return { ok: true, filas, errores, columnas: columnasEncontradas };
}

/** Recibe un Excel en el campo "archivo" (hasta 5 MB). */
const subidaExcel = multer({ storage: multer.memoryStorage(), limits: { fileSize: 5 * 1024 * 1024, files: 1 } });

export function recibirExcel(req: Request, res: Response, next: NextFunction) {
  subidaExcel.single('archivo')(req, res, (error: unknown) => {
    if (error instanceof multer.MulterError && error.code === 'LIMIT_FILE_SIZE') {
      return res.status(413).json({ error: 'El Excel supera los 5 MB' });
    }
    if (error) return res.status(400).json({ error: 'No se pudo leer el archivo' });
    if (!req.file) return res.status(400).json({ error: 'Adjunta un archivo Excel' });
    next();
  });
}

/** "revisar" muestra qué pasaría sin guardar; "guardar" aplica todo o nada. */
export function modoImportacion(req: Request): 'revisar' | 'guardar' {
  return req.query.modo === 'guardar' ? 'guardar' : 'revisar';
}

/** Mensaje de zod en una línea, para los errores de fila. */
export function primerError(issues: { message: string; path: PropertyKey[] }[]): string {
  return issues[0]?.message ?? 'Datos no válidos';
}
