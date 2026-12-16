import { AsyncLocalStorage } from 'node:async_hooks';

/** Datos de la petición en curso que se necesitan lejos de las rutas (por ejemplo, al armar un PDF). */
interface ContextoPeticion {
  /** La empresa activa es de práctica: los PDF llevan la marca de documento de práctica. */
  practica: boolean;
}

export const contextoPeticion = new AsyncLocalStorage<ContextoPeticion>();

export function esPeticionDePractica(): boolean {
  return contextoPeticion.getStore()?.practica ?? false;
}
