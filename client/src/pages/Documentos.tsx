import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import { api, mensajeDeError } from '../api.ts';
import { useSesion } from '../sesion.tsx';
import { Aviso, Cargando, Titulo } from '../components/ui.tsx';
import {
  ACEPTAR_ARCHIVOS,
  CATEGORIAS_DOCUMENTO,
  NOMBRE_CATEGORIA,
  TAMANO_MAXIMO,
  TAMANO_MAXIMO_MB,
  formatearTamano,
  type CategoriaDocumento,
} from '../../../shared/documentos.ts';
import { formatearFecha } from '../../../shared/formato.ts';

interface Documento {
  id: number;
  nombre: string;
  tamano: number;
  categoria: CategoriaDocumento;
  descripcion: string | null;
  subidoEn: string;
  subidoPor: string | null;
}

export function Documentos() {
  const { sesion } = useSesion();
  const esAdmin = sesion?.empresaActiva?.rol === 'administrador';
  const [lista, setLista] = useState<Documento[] | null>(null);
  const [filtro, setFiltro] = useState<string>('');
  const [categoria, setCategoria] = useState<CategoriaDocumento>('general');
  const [descripcion, setDescripcion] = useState('');
  const [archivo, setArchivo] = useState<File | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [subiendo, setSubiendo] = useState(false);
  const entrada = useRef<HTMLInputElement>(null);

  const cargar = useCallback(() => {
    const consulta = filtro ? `?categoria=${encodeURIComponent(filtro)}` : '';
    api
      .get<Documento[]>(`/documentos${consulta}`)
      .then(setLista)
      .catch((err) => setError(mensajeDeError(err)));
  }, [filtro]);
  useEffect(cargar, [cargar]);

  async function subir(e: FormEvent) {
    e.preventDefault();
    if (!archivo) return;
    if (archivo.size > TAMANO_MAXIMO) return setError(`El archivo supera los ${TAMANO_MAXIMO_MB} MB`);
    setSubiendo(true);
    setError(null);
    const datos = new FormData();
    datos.append('categoria', categoria);
    if (descripcion) datos.append('descripcion', descripcion);
    datos.append('archivo', archivo);
    try {
      await api.post('/documentos', datos);
      setArchivo(null);
      setDescripcion('');
      if (entrada.current) entrada.current.value = '';
      cargar();
    } catch (err) {
      setError(mensajeDeError(err));
    } finally {
      setSubiendo(false);
    }
  }

  async function eliminar(doc: Documento) {
    if (!window.confirm(`¿Eliminar "${doc.nombre}"? No se puede deshacer.`)) return;
    try {
      await api.delete(`/documentos/${doc.id}`);
      cargar();
    } catch (err) {
      setError(mensajeDeError(err));
    }
  }

  return (
    <div className="max-w-5xl space-y-6">
      <Titulo descripcion={`PDF, imágenes, Word, Excel, CSV, XML o texto, hasta ${TAMANO_MAXIMO_MB} MB.`}>Documentos</Titulo>

      <form onSubmit={subir} className="tarjeta grid gap-4 sm:grid-cols-[1fr_auto_1fr_auto] sm:items-end">
        <label className="block space-y-1">
          <span className="text-sm font-medium text-slate-700">Archivo</span>
          <input
            ref={entrada}
            type="file"
            required
            accept={ACEPTAR_ARCHIVOS}
            onChange={(e) => setArchivo(e.target.files?.[0] ?? null)}
            className="block w-full text-sm file:mr-3 file:rounded-md file:border-0 file:bg-slate-100 file:px-3 file:py-2 file:text-sm"
          />
        </label>
        <label className="block space-y-1">
          <span className="text-sm font-medium text-slate-700">Categoría</span>
          <select className="campo" value={categoria} onChange={(e) => setCategoria(e.target.value as CategoriaDocumento)}>
            {CATEGORIAS_DOCUMENTO.map((c) => (
              <option key={c} value={c}>
                {NOMBRE_CATEGORIA[c]}
              </option>
            ))}
          </select>
        </label>
        <label className="block space-y-1">
          <span className="text-sm font-medium text-slate-700">Descripción</span>
          <input className="campo" value={descripcion} maxLength={500} onChange={(e) => setDescripcion(e.target.value)} />
        </label>
        <button className="boton" disabled={!archivo || subiendo}>
          {subiendo ? 'Subiendo…' : 'Subir'}
        </button>
      </form>

      {error && <Aviso>{error}</Aviso>}

      <div className="flex items-center gap-2">
        <label htmlFor="filtro" className="text-sm text-slate-600">
          Mostrar
        </label>
        <select id="filtro" className="campo w-auto" value={filtro} onChange={(e) => setFiltro(e.target.value)}>
          <option value="">Todas las categorías</option>
          {CATEGORIAS_DOCUMENTO.map((c) => (
            <option key={c} value={c}>
              {NOMBRE_CATEGORIA[c]}
            </option>
          ))}
        </select>
      </div>

      {!lista ? (
        <Cargando />
      ) : lista.length === 0 ? (
        <p className="text-sm text-slate-500">Aún no hay documentos.</p>
      ) : (
        <div className="tarjeta overflow-x-auto p-0">
          <table className="w-full text-left text-sm">
            <thead className="border-b border-slate-200 bg-slate-50 text-slate-600">
              <tr>
                <th className="px-4 py-2 font-medium">Nombre</th>
                <th className="px-4 py-2 font-medium">Categoría</th>
                <th className="px-4 py-2 font-medium">Tamaño</th>
                <th className="px-4 py-2 font-medium">Subido</th>
                <th className="px-4 py-2" />
              </tr>
            </thead>
            <tbody>
              {lista.map((d) => (
                <tr key={d.id} className="border-b border-slate-100 last:border-0">
                  <td className="px-4 py-2">
                    <p className="font-medium">{d.nombre}</p>
                    {d.descripcion && <p className="text-xs text-slate-500">{d.descripcion}</p>}
                  </td>
                  <td className="px-4 py-2">{NOMBRE_CATEGORIA[d.categoria] ?? d.categoria}</td>
                  <td className="px-4 py-2 text-slate-600">{formatearTamano(d.tamano)}</td>
                  <td className="px-4 py-2 text-slate-600">
                    {formatearFecha(d.subidoEn)}
                    {d.subidoPor && <span className="block text-xs">{d.subidoPor}</span>}
                  </td>
                  <td className="px-4 py-2 text-right whitespace-nowrap">
                    <a className="boton-secundario py-1" href={`/api/documentos/${d.id}/descargar`}>
                      Descargar
                    </a>
                    {esAdmin && (
                      <button className="ml-2 text-sm text-red-700 underline" onClick={() => void eliminar(d)}>
                        Eliminar
                      </button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
