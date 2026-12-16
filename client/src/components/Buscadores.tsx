import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../api.ts';
import { formatearPesos } from '../../../shared/formato.ts';
import { formatearRut } from '../../../shared/rut.ts';

export interface TerceroElegido {
  id: number;
  rut: string;
  razonSocial: string;
  plazoPagoDias: number;
  activo: boolean;
}

export interface ProductoElegido {
  id: number;
  codigo: string;
  nombre: string;
  tipo: 'producto' | 'servicio';
  unidad: string;
  precioNeto: number;
  exento: boolean;
  activo: boolean;
}

/** Buscador de clientes o proveedores activos por razón social o RUT. */
export function BuscarTercero({ tipo, elegir }: { tipo: 'cliente' | 'proveedor'; elegir: (t: TerceroElegido) => void }) {
  const [texto, setTexto] = useState('');
  const [resultados, setResultados] = useState<TerceroElegido[]>([]);
  useEffect(() => {
    const t = setTimeout(() => {
      api
        .get<TerceroElegido[]>(`/terceros?tipo=${tipo}${texto.trim() ? `&buscar=${encodeURIComponent(texto.trim())}` : ''}`)
        .then((lista) => setResultados(lista.filter((c) => c.activo).slice(0, 8)))
        .catch(() => setResultados([]));
    }, 250);
    return () => clearTimeout(t);
  }, [texto, tipo]);
  return (
    <div className="relative">
      <input className="campo" placeholder="Buscar por razón social o RUT" value={texto} onChange={(e) => setTexto(e.target.value)} />
      {texto && (
        <ul className="absolute z-10 mt-1 w-full overflow-hidden rounded-md border border-slate-200 bg-white text-sm shadow-lg">
          {resultados.length === 0 ? (
            <li className="px-3 py-2 text-slate-500">
              Sin resultados.{' '}
              <Link className="text-sky-700 hover:underline" to={tipo === 'cliente' ? '/maestros/clientes' : '/maestros/proveedores'}>
                Crear {tipo}
              </Link>
            </li>
          ) : (
            resultados.map((c) => (
              <li key={c.id}>
                <button type="button" className="w-full px-3 py-2 text-left hover:bg-slate-50" onClick={() => elegir(c)}>
                  {c.razonSocial} <span className="text-slate-500">{formatearRut(c.rut)}</span>
                </button>
              </li>
            ))
          )}
        </ul>
      )}
    </div>
  );
}

/** Buscador de productos activos para agregar una línea. Muestra el precio de venta. */
export function BuscarProducto({ elegir, mostrarPrecio = true }: { elegir: (p: ProductoElegido) => void; mostrarPrecio?: boolean }) {
  const [texto, setTexto] = useState('');
  const [resultados, setResultados] = useState<ProductoElegido[]>([]);
  useEffect(() => {
    if (!texto.trim()) return setResultados([]);
    const t = setTimeout(() => {
      api
        .get<ProductoElegido[]>(`/productos?buscar=${encodeURIComponent(texto.trim())}`)
        .then((lista) => setResultados(lista.filter((p) => p.activo).slice(0, 8)))
        .catch(() => setResultados([]));
    }, 250);
    return () => clearTimeout(t);
  }, [texto]);
  return (
    <div className="relative w-72">
      <input className="campo" placeholder="Agregar producto por código o nombre" value={texto} onChange={(e) => setTexto(e.target.value)} />
      {texto.trim() && (
        <ul className="absolute right-0 z-10 mt-1 w-full overflow-hidden rounded-md border border-slate-200 bg-white text-sm shadow-lg">
          {resultados.length === 0 ? (
            <li className="px-3 py-2 text-slate-500">Sin resultados</li>
          ) : (
            resultados.map((p) => (
              <li key={p.id}>
                <button
                  type="button"
                  className="flex w-full justify-between gap-2 px-3 py-2 text-left hover:bg-slate-50"
                  onClick={() => {
                    elegir(p);
                    setTexto('');
                  }}
                >
                  <span>
                    <span className="font-mono text-slate-500">{p.codigo}</span> {p.nombre}
                  </span>
                  {mostrarPrecio && <span className="whitespace-nowrap">{formatearPesos(p.precioNeto)}</span>}
                </button>
              </li>
            ))
          )}
        </ul>
      )}
    </div>
  );
}
