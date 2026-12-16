import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { api, ErrorApi, mensajeDeError } from '../../api.ts';
import { ImportarExcel } from '../../components/ImportarExcel.tsx';
import { Aviso, Campo, Cargando, Casilla, Insignia, Titulo } from '../../components/ui.tsx';
import { NOMBRE_TIPO_PRODUCTO, TIPOS_PRODUCTO, type TipoProducto } from '../../../../shared/maestros.ts';
import { formatearPesos } from '../../../../shared/formato.ts';
import { calcularTotal } from '../../../../shared/montos.ts';

interface Producto {
  id: number;
  codigo: string;
  nombre: string;
  tipo: TipoProducto;
  unidad: string;
  precioNeto: number;
  exento: boolean;
  activo: boolean;
}

type Formulario = Omit<Producto, 'id'> & { id?: number };

const vacio: Formulario = { codigo: '', nombre: '', tipo: 'producto', unidad: 'UN', precioNeto: 0, exento: false, activo: true };

export function Productos() {
  const [lista, setLista] = useState<Producto[] | null>(null);
  const [buscar, setBuscar] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [editando, setEditando] = useState<Formulario | null>(null);
  const [errorCampo, setErrorCampo] = useState<{ campo?: string; mensaje: string } | null>(null);
  const [guardando, setGuardando] = useState(false);
  const [verImportar, setVerImportar] = useState(false);

  const cargar = useCallback(() => {
    const q = buscar.trim() ? `?buscar=${encodeURIComponent(buscar.trim())}` : '';
    api
      .get<Producto[]>(`/productos${q}`)
      .then(setLista)
      .catch((err) => setError(mensajeDeError(err)));
  }, [buscar]);
  useEffect(() => {
    const t = setTimeout(cargar, 250);
    return () => clearTimeout(t);
  }, [cargar]);

  async function guardar(e: FormEvent) {
    e.preventDefault();
    if (!editando) return;
    setGuardando(true);
    setErrorCampo(null);
    const { id, ...datos } = editando;
    try {
      if (id) await api.put(`/productos/${id}`, datos);
      else await api.post('/productos', datos);
      setEditando(null);
      cargar();
    } catch (err) {
      setErrorCampo({ campo: err instanceof ErrorApi ? err.campo : undefined, mensaje: mensajeDeError(err) });
    } finally {
      setGuardando(false);
    }
  }

  const errorDe = (campo: string) => (errorCampo?.campo === campo ? errorCampo.mensaje : undefined);
  const cambiar = (cambio: Partial<Formulario>) => editando && setEditando({ ...editando, ...cambio });

  return (
    <div className="max-w-6xl space-y-6">
      <Titulo descripcion="Precios netos en pesos; el IVA se calcula al vender o comprar.">Productos y servicios</Titulo>

      {error && <Aviso>{error}</Aviso>}

      <div className="flex flex-wrap items-center gap-2">
        <input
          className="campo w-72"
          placeholder="Buscar por código o nombre"
          value={buscar}
          onChange={(e) => setBuscar(e.target.value)}
        />
        <div className="ml-auto flex flex-wrap gap-2">
          <button className="boton-secundario" onClick={() => setVerImportar((v) => !v)}>
            Importar Excel
          </button>
          {lista && lista.length > 0 && (
            <a className="boton-secundario" href="/api/productos/exportar" download>
              Exportar Excel
            </a>
          )}
          <button
            className="boton"
            onClick={() => {
              setErrorCampo(null);
              setEditando({ ...vacio });
            }}
          >
            Nuevo producto
          </button>
        </div>
      </div>

      {verImportar && (
        <ImportarExcel
          ruta="/productos/importar"
          plantilla="/productos/plantilla"
          descripcion="Columnas obligatorias: Código y Nombre. También: Tipo, Unidad, Precio neto (en pesos enteros), Exento y Activo. Si el código ya existe, se actualiza."
          alTerminar={cargar}
        />
      )}

      {editando && (
        <form onSubmit={guardar} className="tarjeta space-y-4">
          <h2 className="font-medium text-slate-900">{editando.id ? editando.nombre : 'Nuevo producto o servicio'}</h2>
          <div className="grid gap-4 sm:grid-cols-[10rem_1fr_10rem]">
            <Campo
              etiqueta="Código"
              required
              maxLength={40}
              value={editando.codigo}
              error={errorDe('codigo')}
              onChange={(e) => cambiar({ codigo: e.target.value })}
            />
            <Campo
              etiqueta="Nombre"
              required
              maxLength={200}
              value={editando.nombre}
              error={errorDe('nombre')}
              onChange={(e) => cambiar({ nombre: e.target.value })}
            />
            <label className="block space-y-1">
              <span className="text-sm font-medium text-slate-700">Tipo</span>
              <select className="campo" value={editando.tipo} onChange={(e) => cambiar({ tipo: e.target.value as TipoProducto })}>
                {TIPOS_PRODUCTO.map((t) => (
                  <option key={t} value={t}>
                    {NOMBRE_TIPO_PRODUCTO[t]}
                  </option>
                ))}
              </select>
            </label>
          </div>
          <div className="grid gap-4 sm:grid-cols-[10rem_12rem_1fr]">
            <Campo
              etiqueta="Unidad"
              maxLength={20}
              value={editando.unidad}
              ayuda="UN, KG, HR, MES…"
              onChange={(e) => cambiar({ unidad: e.target.value.toUpperCase() })}
            />
            <Campo
              etiqueta="Precio neto"
              type="number"
              min={0}
              step={1}
              value={editando.precioNeto}
              error={errorDe('precioNeto')}
              ayuda={
                editando.exento
                  ? 'Exento de IVA'
                  : `Con IVA: ${formatearPesos(calcularTotal(editando.precioNeto))}`
              }
              onChange={(e) => cambiar({ precioNeto: Math.max(0, Math.trunc(Number(e.target.value) || 0)) })}
            />
          </div>
          <div className="flex flex-wrap gap-6">
            <Casilla etiqueta="Exento de IVA" marcada={editando.exento} cambiar={(v) => cambiar({ exento: v })} />
            <Casilla etiqueta="Activo" marcada={editando.activo} cambiar={(v) => cambiar({ activo: v })} />
          </div>
          {errorCampo && !['codigo', 'nombre', 'precioNeto'].includes(errorCampo.campo ?? '') && <Aviso>{errorCampo.mensaje}</Aviso>}
          <div className="flex gap-2">
            <button className="boton" disabled={guardando}>
              {guardando ? 'Guardando…' : 'Guardar'}
            </button>
            <button type="button" className="boton-secundario" onClick={() => setEditando(null)}>
              Cancelar
            </button>
          </div>
        </form>
      )}

      {!lista ? (
        <Cargando />
      ) : lista.length === 0 ? (
        <p className="text-sm text-slate-500">
          {buscar ? 'Ningún producto coincide con la búsqueda.' : 'Aún no hay productos. Agrégalos uno a uno o impórtalos desde Excel.'}
        </p>
      ) : (
        <div className="tarjeta overflow-x-auto p-0">
          <table className="w-full text-left text-sm">
            <thead className="border-b border-slate-200 bg-slate-50 text-slate-600">
              <tr>
                <th className="px-4 py-2 font-medium">Código</th>
                <th className="px-4 py-2 font-medium">Nombre</th>
                <th className="px-4 py-2 font-medium">Unidad</th>
                <th className="px-4 py-2 text-right font-medium">Precio neto</th>
                <th className="px-4 py-2" />
              </tr>
            </thead>
            <tbody>
              {lista.map((p) => (
                <tr key={p.id} className={`border-b border-slate-100 last:border-0 ${p.activo ? '' : 'text-slate-400'}`}>
                  <td className="px-4 py-2 font-mono whitespace-nowrap">{p.codigo}</td>
                  <td className="px-4 py-2">
                    {p.nombre} {p.tipo === 'servicio' && <Insignia tono="azul">Servicio</Insignia>}{' '}
                    {p.exento && <Insignia tono="verde">Exento</Insignia>} {!p.activo && <Insignia>Inactivo</Insignia>}
                  </td>
                  <td className="px-4 py-2">{p.unidad}</td>
                  <td className="px-4 py-2 text-right whitespace-nowrap">{formatearPesos(p.precioNeto)}</td>
                  <td className="px-4 py-2 text-right">
                    <button
                      className="text-sky-700 hover:underline"
                      onClick={() => {
                        setErrorCampo(null);
                        setEditando({ ...p });
                      }}
                    >
                      Editar
                    </button>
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
