import { useRef, useState } from 'react';
import { api, ErrorApi, mensajeDeError } from '../api.ts';
import { Aviso } from './ui.tsx';

export interface Resultado {
  nuevas: number;
  actualizadas: number;
  sinCambios: number;
  filas: number;
  guardado: boolean;
  errores: { fila: number; error: string }[];
}

/**
 * Importación desde Excel en dos pasos: primero revisa el archivo y muestra qué va a pasar
 * (y los errores por fila); recién al confirmar se guarda, todo o nada.
 */
export function ImportarExcel({
  ruta,
  plantilla,
  consulta = '',
  descripcion,
  alTerminar,
  textos,
}: {
  /** Por ejemplo "/cuentas/importar". */
  ruta: string;
  /** Enlace a la plantilla .xlsx. */
  plantilla: string;
  /** Parámetros extra, por ejemplo "como=cliente". */
  consulta?: string;
  descripcion: string;
  alTerminar: () => void;
  /** Mensajes propios, para importaciones que no crean ni actualizan fichas. */
  textos?: { resumen: (r: Resultado) => string; listo: (r: Resultado) => string };
}) {
  const [archivo, setArchivo] = useState<File | null>(null);
  const [resultado, setResultado] = useState<Resultado | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [ocupado, setOcupado] = useState(false);
  const [listo, setListo] = useState<string | null>(null);
  const entrada = useRef<HTMLInputElement>(null);

  async function enviar(modo: 'revisar' | 'guardar', elegido = archivo) {
    if (!elegido) return;
    setOcupado(true);
    setError(null);
    const datos = new FormData();
    datos.append('archivo', elegido);
    const extra = consulta ? `&${consulta}` : '';
    try {
      const r = await api.post<Resultado>(`${ruta}?modo=${modo}${extra}`, datos);
      if (modo === 'guardar') {
        setListo(textos ? textos.listo(r) : `Listo: ${r.nuevas} nuevos y ${r.actualizadas} actualizados.`);
        setResultado(null);
        setArchivo(null);
        if (entrada.current) entrada.current.value = '';
        alTerminar();
      } else {
        setResultado(r);
      }
    } catch (err) {
      // Si al guardar aparecen errores (alguien cambió algo entretanto), se muestran igual.
      if (err instanceof ErrorApi && err.estado === 422) {
        setResultado(null);
      }
      setError(mensajeDeError(err));
    } finally {
      setOcupado(false);
    }
  }

  return (
    <div className="tarjeta space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <h2 className="font-medium text-slate-900">Importar desde Excel</h2>
          <p className="text-sm text-slate-600">{descripcion}</p>
        </div>
        <a className="text-sm text-sky-700 underline" href={`/api${plantilla}`} download>
          Descargar plantilla
        </a>
      </div>

      <input
        ref={entrada}
        type="file"
        accept=".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
        onChange={(e) => {
          const elegido = e.target.files?.[0] ?? null;
          setArchivo(elegido);
          setResultado(null);
          setListo(null);
          if (elegido) void enviar('revisar', elegido);
        }}
        className="block w-full text-sm file:mr-3 file:rounded-md file:border-0 file:bg-slate-100 file:px-3 file:py-2 file:text-sm"
      />

      {ocupado && <p className="text-sm text-slate-500">Revisando el archivo…</p>}
      {error && <Aviso>{error}</Aviso>}
      {listo && <Aviso tipo="exito">{listo}</Aviso>}

      {resultado && (
        <div className="space-y-3">
          {textos ? (
            <p className="text-sm text-slate-700">{textos.resumen(resultado)}</p>
          ) : (
            <p className="text-sm text-slate-700">
              {resultado.filas} filas leídas: <strong>{resultado.nuevas}</strong> nuevas,{' '}
              <strong>{resultado.actualizadas}</strong> con cambios y {resultado.sinCambios} iguales.
            </p>
          )}
          {resultado.errores.length > 0 ? (
            <>
              <Aviso>Corrige estas filas en el Excel y vuelve a subirlo. No se guardó nada.</Aviso>
              <ul className="max-h-64 overflow-y-auto rounded-md border border-slate-200 text-sm">
                {resultado.errores.map((e, i) => (
                  <li key={i} className="border-b border-slate-100 px-3 py-1.5 last:border-0">
                    {e.fila > 0 && <span className="font-medium">Fila {e.fila}: </span>}
                    {e.error}
                  </li>
                ))}
              </ul>
            </>
          ) : resultado.nuevas + resultado.actualizadas === 0 ? (
            <Aviso tipo="info">El archivo no trae cambios.</Aviso>
          ) : (
            <button className="boton" disabled={ocupado} onClick={() => void enviar('guardar')}>
              Guardar {resultado.nuevas + resultado.actualizadas} cambios
            </button>
          )}
        </div>
      )}
    </div>
  );
}
