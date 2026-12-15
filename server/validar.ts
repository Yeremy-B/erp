import type { Response } from 'express';
import type { z } from 'zod';

/** Valida el cuerpo de una petición. Si falla, responde 400 con el primer error y devuelve null. */
export function validar<T extends z.ZodType>(esquema: T, datos: unknown, res: Response): z.infer<T> | null {
  const resultado = esquema.safeParse(datos);
  if (resultado.success) return resultado.data;
  const primero = resultado.error.issues[0];
  res.status(400).json({
    error: primero?.message ?? 'Datos no válidos',
    campo: primero?.path.join('.') || undefined,
  });
  return null;
}

/** Lee un id numérico de la URL. */
export function idDeRuta(valor: unknown): number | null {
  const id = Number(valor);
  return Number.isSafeInteger(id) && id > 0 ? id : null;
}
