/** Llamadas a la API. La sesión viaja en una cookie httpOnly, así que no hay token que guardar. */

export class ErrorApi extends Error {
  constructor(
    message: string,
    public estado: number,
    public campo?: string,
    /** Lista de problemas que manda el servidor, cuando hay varios (por ejemplo, datos que faltan en las fichas). */
    public detalles: string[] = [],
  ) {
    super(message);
  }
}

async function pedir<T>(metodo: string, ruta: string, cuerpo?: unknown): Promise<T> {
  const esFormulario = cuerpo instanceof FormData;
  const res = await fetch(`/api${ruta}`, {
    method: metodo,
    credentials: 'same-origin',
    headers: cuerpo && !esFormulario ? { 'Content-Type': 'application/json' } : undefined,
    body: cuerpo === undefined ? undefined : esFormulario ? cuerpo : JSON.stringify(cuerpo),
  });
  if (res.status === 204) return undefined as T;
  const datos = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new ErrorApi(datos.error ?? 'Ocurrió un error, intenta de nuevo', res.status, datos.campo, datos.errores ?? []);
  }
  return datos as T;
}

/** Descarga un archivo que genera la API. Si el servidor responde con un error, lo lanza como ErrorApi. */
export async function descargar(ruta: string): Promise<void> {
  const res = await fetch(`/api${ruta}`, { credentials: 'same-origin' });
  if (!res.ok) {
    const datos = await res.json().catch(() => ({}));
    throw new ErrorApi(datos.error ?? 'No se pudo descargar el archivo', res.status, datos.campo, datos.errores ?? []);
  }
  const nombre = /filename="?([^";]+)"?/.exec(res.headers.get('Content-Disposition') ?? '')?.[1] ?? 'archivo';
  const url = URL.createObjectURL(await res.blob());
  const a = document.createElement('a');
  a.href = url;
  a.download = nombre;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

export const api = {
  get: <T>(ruta: string) => pedir<T>('GET', ruta),
  post: <T>(ruta: string, cuerpo?: unknown) => pedir<T>('POST', ruta, cuerpo ?? {}),
  put: <T>(ruta: string, cuerpo: unknown) => pedir<T>('PUT', ruta, cuerpo),
  patch: <T>(ruta: string, cuerpo: unknown) => pedir<T>('PATCH', ruta, cuerpo),
  delete: <T>(ruta: string) => pedir<T>('DELETE', ruta),
};

export function mensajeDeError(error: unknown): string {
  return error instanceof Error ? error.message : 'Ocurrió un error, intenta de nuevo';
}
