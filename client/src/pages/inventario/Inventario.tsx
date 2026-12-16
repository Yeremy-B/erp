import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { Link } from 'react-router-dom';
import { api, ErrorApi, mensajeDeError } from '../../api.ts';
import { useSesion } from '../../sesion.tsx';
import { ImportarExcel } from '../../components/ImportarExcel.tsx';
import { Aviso, Cargando, Casilla, Insignia, Titulo } from '../../components/ui.tsx';
import { formatearCantidad, formatearDia, formatearPesos, hoyIso } from '../../../../shared/formato.ts';
import {
  NOMBRE_MOVIMIENTO_MANUAL,
  TIPOS_MOVIMIENTO_MANUAL,
  type TipoMovimiento,
  type TipoMovimientoManual,
} from '../../../../shared/inventario.ts';

export interface Bodega {
  id: number;
  codigo: string;
  nombre: string;
  direccion: string | null;
  activa: boolean;
}

interface Existencia {
  productoId: number;
  codigo: string;
  nombre: string;
  unidad: string;
  bodegaId: number;
  bodega: string;
  cantidad: number;
  costoPromedio: number;
  valor: number;
}

export interface Movimiento {
  id: number;
  fecha: string;
  tipo: TipoMovimiento;
  nombreTipo: string;
  bodegaId: number;
  bodega: string;
  productoId: number;
  codigo: string;
  producto: string;
  unidad: string;
  cantidad: number;
  costo: number;
  documentoVentaId: number | null;
  documentoCompraId: number | null;
  nota: string | null;
}

interface Producto {
  id: number;
  codigo: string;
  nombre: string;
  tipo: 'producto' | 'servicio';
  unidad: string;
  activo: boolean;
}

type Pestana = 'existencias' | 'movimientos' | 'bodegas';

export function Inventario() {
  const [pestana, setPestana] = useState<Pestana>('existencias');
  const [bodegas, setBodegas] = useState<Bodega[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [recarga, setRecarga] = useState(0);

  const cargarBodegas = useCallback(() => {
    api
      .get<Bodega[]>('/inventario/bodegas')
      .then(setBodegas)
      .catch((err) => setError(mensajeDeError(err)));
  }, []);
  useEffect(cargarBodegas, [cargarBodegas]);

  const pestanas: [Pestana, string][] = [
    ['existencias', 'Existencias'],
    ['movimientos', 'Movimientos'],
    ['bodegas', 'Bodegas'],
  ];

  return (
    <div className="max-w-6xl space-y-6">
      <Titulo descripcion="Stock por bodega, valorizado al costo promedio ponderado. Las facturas y boletas descuentan stock; las notas de crédito lo devuelven.">
        Inventario
      </Titulo>
      {error && <Aviso>{error}</Aviso>}
      <div className="flex gap-1 border-b border-slate-200">
        {pestanas.map(([clave, texto]) => (
          <button
            key={clave}
            className={`-mb-px border-b-2 px-4 py-2 text-sm ${pestana === clave ? 'border-sky-700 font-medium text-sky-800' : 'border-transparent text-slate-600 hover:text-slate-900'}`}
            onClick={() => setPestana(clave)}
          >
            {texto}
          </button>
        ))}
      </div>
      {!bodegas ? (
        <Cargando />
      ) : pestana === 'existencias' ? (
        <Existencias bodegas={bodegas} recarga={recarga} alMover={() => setRecarga((n) => n + 1)} />
      ) : pestana === 'movimientos' ? (
        <Movimientos bodegas={bodegas} recarga={recarga} alMover={() => setRecarga((n) => n + 1)} />
      ) : (
        <Bodegas bodegas={bodegas} alCambiar={cargarBodegas} />
      )}
    </div>
  );
}

function Existencias({ bodegas, recarga, alMover }: { bodegas: Bodega[]; recarga: number; alMover: () => void }) {
  const [lista, setLista] = useState<Existencia[] | null>(null);
  const [bodegaId, setBodegaId] = useState('');
  const [buscar, setBuscar] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [verImportar, setVerImportar] = useState(false);
  const [verMovimiento, setVerMovimiento] = useState(false);

  const consulta = new URLSearchParams();
  if (bodegaId) consulta.set('bodegaId', bodegaId);
  if (buscar.trim()) consulta.set('buscar', buscar.trim());
  const q = consulta.toString();

  const cargar = useCallback(() => {
    api
      .get<Existencia[]>(`/inventario/existencias${q ? `?${q}` : ''}`)
      .then(setLista)
      .catch((err) => setError(mensajeDeError(err)));
  }, [q]);
  useEffect(() => {
    const t = setTimeout(cargar, 250);
    return () => clearTimeout(t);
  }, [cargar, recarga]);

  const valorTotal = (lista ?? []).reduce((s, e) => s + e.valor, 0);

  return (
    <div className="space-y-4">
      {error && <Aviso>{error}</Aviso>}
      <div className="flex flex-wrap items-center gap-2">
        <select className="campo w-52" value={bodegaId} onChange={(e) => setBodegaId(e.target.value)}>
          <option value="">Todas las bodegas</option>
          {bodegas.map((b) => (
            <option key={b.id} value={b.id}>
              {b.nombre}
            </option>
          ))}
        </select>
        <input className="campo w-64" placeholder="Buscar por código o nombre" value={buscar} onChange={(e) => setBuscar(e.target.value)} />
        <div className="ml-auto flex flex-wrap gap-2">
          <button className="boton-secundario" onClick={() => setVerImportar((v) => !v)}>
            Inventario inicial desde Excel
          </button>
          {lista && lista.length > 0 && (
            <a className="boton-secundario" href={`/api/inventario/existencias/exportar${q ? `?${q}` : ''}`} download>
              Exportar Excel
            </a>
          )}
          <button className="boton" onClick={() => setVerMovimiento((v) => !v)}>
            Registrar movimiento
          </button>
        </div>
      </div>

      {verImportar && (
        <ImportarExcel
          ruta="/inventario/inventario-inicial/importar"
          plantilla="/inventario/inventario-inicial/plantilla"
          descripcion="Columnas: Bodega (código; si falta, la principal), Código del producto, Cantidad y Costo unitario en pesos. Se carga una vez por producto y bodega; después se usan ajustes."
          textos={{
            resumen: (r) => `${r.filas} filas leídas: ${r.nuevas} productos listos para cargar.`,
            listo: (r) => `Listo: se cargó el stock inicial de ${r.nuevas} productos.`,
          }}
          alTerminar={() => {
            cargar();
            alMover();
          }}
        />
      )}

      {verMovimiento && (
        <NuevoMovimiento
          bodegas={bodegas}
          alTerminar={() => {
            setVerMovimiento(false);
            cargar();
            alMover();
          }}
          alCancelar={() => setVerMovimiento(false)}
        />
      )}

      {!lista ? (
        <Cargando />
      ) : lista.length === 0 ? (
        <p className="text-sm text-slate-500">
          {q ? 'Nada coincide con el filtro.' : 'Aún no hay stock. Carga el inventario inicial desde Excel o registra una entrada.'}
        </p>
      ) : (
        <div className="tarjeta overflow-x-auto p-0">
          <table className="w-full text-left text-sm">
            <thead className="border-b border-slate-200 bg-slate-50 text-slate-600">
              <tr>
                <th className="px-4 py-2 font-medium">Producto</th>
                <th className="px-4 py-2 font-medium">Bodega</th>
                <th className="px-4 py-2 text-right font-medium">Cantidad</th>
                <th className="px-4 py-2 text-right font-medium">Costo promedio</th>
                <th className="px-4 py-2 text-right font-medium">Valor</th>
              </tr>
            </thead>
            <tbody>
              {lista.map((e) => (
                <tr key={`${e.productoId}-${e.bodegaId}`} className="border-b border-slate-100 last:border-0">
                  <td className="px-4 py-2">
                    <Link className="text-sky-700 hover:underline" to={`/inventario/kardex/${e.productoId}`}>
                      <span className="font-mono">{e.codigo}</span> {e.nombre}
                    </Link>
                  </td>
                  <td className="px-4 py-2">{e.bodega}</td>
                  <td
                    className={`px-4 py-2 text-right whitespace-nowrap ${e.cantidad < 0 ? 'font-medium text-red-700' : ''}`}
                    title={e.cantidad < 0 ? 'Vendido sin stock: se regulariza cuando entre la mercadería' : undefined}
                  >
                    {formatearCantidad(e.cantidad)} {e.unidad}
                  </td>
                  <td className="px-4 py-2 text-right whitespace-nowrap">{formatearPesos(Math.round(e.costoPromedio))}</td>
                  <td className="px-4 py-2 text-right whitespace-nowrap">{formatearPesos(e.valor)}</td>
                </tr>
              ))}
            </tbody>
            <tfoot className="border-t border-slate-200 bg-slate-50 font-medium">
              <tr>
                <td className="px-4 py-2" colSpan={4}>
                  Valor total
                </td>
                <td className="px-4 py-2 text-right whitespace-nowrap">{formatearPesos(valorTotal)}</td>
              </tr>
            </tfoot>
          </table>
        </div>
      )}
    </div>
  );
}

interface LineaMovimiento {
  clave: number;
  producto: Producto | null;
  cantidad: string;
  costoUnitario: string;
}

let claveLinea = 1;
const lineaNueva = (): LineaMovimiento => ({ clave: claveLinea++, producto: null, cantidad: '1', costoUnitario: '' });

function NuevoMovimiento({ bodegas, alTerminar, alCancelar }: { bodegas: Bodega[]; alTerminar: () => void; alCancelar: () => void }) {
  const activas = bodegas.filter((b) => b.activa);
  const [tipo, setTipo] = useState<TipoMovimientoManual>('entrada');
  const [fecha, setFecha] = useState(hoyIso());
  const [bodegaId, setBodegaId] = useState(activas[0]?.id ?? 0);
  const [bodegaDestinoId, setBodegaDestinoId] = useState(activas[1]?.id ?? 0);
  const [nota, setNota] = useState('');
  const [lineas, setLineas] = useState<LineaMovimiento[]>([lineaNueva()]);
  const [error, setError] = useState<{ campo?: string; mensaje: string } | null>(null);
  const [guardando, setGuardando] = useState(false);

  const cambiar = (clave: number, cambio: Partial<LineaMovimiento>) =>
    setLineas((ls) => ls.map((l) => (l.clave === clave ? { ...l, ...cambio } : l)));

  async function guardar(e: FormEvent) {
    e.preventDefault();
    setError(null);
    if (lineas.some((l) => !l.producto)) return setError({ mensaje: 'Elige el producto de cada línea' });
    setGuardando(true);
    try {
      await api.post('/inventario/movimientos', {
        tipo,
        fecha,
        bodegaId,
        bodegaDestinoId: tipo === 'traspaso' ? bodegaDestinoId : null,
        nota: nota.trim() || undefined,
        lineas: lineas.map((l) => ({
          productoId: l.producto!.id,
          cantidad: Number(l.cantidad.replace(',', '.')),
          costoUnitario: tipo === 'entrada' && l.costoUnitario.trim() !== '' ? Math.trunc(Number(l.costoUnitario)) : null,
        })),
      });
      alTerminar();
    } catch (err) {
      setError({ campo: err instanceof ErrorApi ? err.campo : undefined, mensaje: mensajeDeError(err) });
    } finally {
      setGuardando(false);
    }
  }

  return (
    <form onSubmit={guardar} className="tarjeta space-y-4">
      <h2 className="font-medium text-slate-900">Registrar movimiento</h2>
      <div className="grid gap-4 sm:grid-cols-4">
        <label className="block space-y-1">
          <span className="text-sm font-medium text-slate-700">Tipo</span>
          <select className="campo" value={tipo} onChange={(e) => setTipo(e.target.value as TipoMovimientoManual)}>
            {TIPOS_MOVIMIENTO_MANUAL.map((t) => (
              <option key={t} value={t}>
                {NOMBRE_MOVIMIENTO_MANUAL[t]}
              </option>
            ))}
          </select>
        </label>
        <label className="block space-y-1">
          <span className="text-sm font-medium text-slate-700">Fecha</span>
          <input className="campo" type="date" required value={fecha} onChange={(e) => setFecha(e.target.value)} />
        </label>
        <label className="block space-y-1">
          <span className="text-sm font-medium text-slate-700">{tipo === 'traspaso' ? 'Desde la bodega' : 'Bodega'}</span>
          <select className="campo" value={bodegaId} onChange={(e) => setBodegaId(Number(e.target.value))}>
            {activas.map((b) => (
              <option key={b.id} value={b.id}>
                {b.nombre}
              </option>
            ))}
          </select>
        </label>
        {tipo === 'traspaso' && (
          <label className="block space-y-1">
            <span className="text-sm font-medium text-slate-700">Hacia la bodega</span>
            <select className="campo" value={bodegaDestinoId} onChange={(e) => setBodegaDestinoId(Number(e.target.value))}>
              <option value={0}>Elige…</option>
              {activas
                .filter((b) => b.id !== bodegaId)
                .map((b) => (
                  <option key={b.id} value={b.id}>
                    {b.nombre}
                  </option>
                ))}
            </select>
            {error?.campo === 'bodegaDestinoId' && <span className="text-sm text-red-600">{error.mensaje}</span>}
          </label>
        )}
      </div>
      {tipo === 'traspaso' && activas.length < 2 && <Aviso tipo="info">Para traspasar necesitas al menos dos bodegas activas. Créalas en la pestaña Bodegas.</Aviso>}

      <div className="space-y-2">
        {lineas.map((l) => (
          <div key={l.clave} className="grid items-start gap-2 sm:grid-cols-[1fr_8rem_10rem_2rem]">
            {l.producto ? (
              <div className="flex items-center gap-2 rounded-md border border-slate-200 bg-slate-50 px-3 py-2 text-sm">
                <span className="flex-1">
                  <span className="font-mono text-slate-500">{l.producto.codigo}</span> {l.producto.nombre}
                </span>
                <button type="button" className="text-sky-700 hover:underline" onClick={() => cambiar(l.clave, { producto: null })}>
                  Cambiar
                </button>
              </div>
            ) : (
              <BuscarProductoStock elegir={(p) => cambiar(l.clave, { producto: p })} />
            )}
            <input
              className="campo"
              inputMode="decimal"
              aria-label="Cantidad"
              placeholder="Cantidad"
              value={l.cantidad}
              onChange={(e) => cambiar(l.clave, { cantidad: e.target.value })}
            />
            {tipo === 'entrada' ? (
              <input
                className="campo"
                type="number"
                min={0}
                step={1}
                aria-label="Costo unitario"
                placeholder="Costo unitario"
                value={l.costoUnitario}
                onChange={(e) => cambiar(l.clave, { costoUnitario: e.target.value })}
              />
            ) : (
              <span />
            )}
            {lineas.length > 1 ? (
              <button
                type="button"
                className="px-2 py-2 text-slate-400 hover:text-red-600"
                aria-label="Quitar línea"
                onClick={() => setLineas((ls) => ls.filter((x) => x.clave !== l.clave))}
              >
                ✕
              </button>
            ) : (
              <span />
            )}
          </div>
        ))}
        <button type="button" className="text-sm text-sky-700 hover:underline" onClick={() => setLineas((ls) => [...ls, lineaNueva()])}>
          + Agregar producto
        </button>
        {tipo === 'entrada' && <p className="text-xs text-slate-500">Si dejas el costo vacío, entra al costo promedio actual.</p>}
      </div>

      <label className="block space-y-1">
        <span className="text-sm font-medium text-slate-700">{tipo === 'salida' ? 'Motivo (obligatorio)' : 'Nota'}</span>
        <input className="campo" maxLength={200} value={nota} onChange={(e) => setNota(e.target.value)} placeholder={tipo === 'salida' ? 'Merma, consumo interno, producto dañado…' : ''} />
        {error?.campo === 'nota' && <span className="text-sm text-red-600">{error.mensaje}</span>}
      </label>

      {error && error.campo !== 'nota' && error.campo !== 'bodegaDestinoId' && <Aviso>{error.mensaje}</Aviso>}
      <div className="flex gap-2">
        <button className="boton" disabled={guardando}>
          {guardando ? 'Guardando…' : 'Guardar movimiento'}
        </button>
        <button type="button" className="boton-secundario" onClick={alCancelar}>
          Cancelar
        </button>
      </div>
    </form>
  );
}

function BuscarProductoStock({ elegir }: { elegir: (p: Producto) => void }) {
  const [texto, setTexto] = useState('');
  const [resultados, setResultados] = useState<Producto[]>([]);
  useEffect(() => {
    if (!texto.trim()) return setResultados([]);
    const t = setTimeout(() => {
      api
        .get<Producto[]>(`/productos?buscar=${encodeURIComponent(texto.trim())}`)
        .then((lista) => setResultados(lista.filter((p) => p.tipo === 'producto').slice(0, 8)))
        .catch(() => setResultados([]));
    }, 250);
    return () => clearTimeout(t);
  }, [texto]);
  return (
    <div className="relative">
      <input className="campo" placeholder="Buscar producto por código o nombre" value={texto} onChange={(e) => setTexto(e.target.value)} />
      {texto.trim() && (
        <ul className="absolute z-10 mt-1 w-full overflow-hidden rounded-md border border-slate-200 bg-white text-sm shadow-lg">
          {resultados.length === 0 ? (
            <li className="px-3 py-2 text-slate-500">Sin resultados (los servicios no llevan stock)</li>
          ) : (
            resultados.map((p) => (
              <li key={p.id}>
                <button type="button" className="w-full px-3 py-2 text-left hover:bg-slate-50" onClick={() => elegir(p)}>
                  <span className="font-mono text-slate-500">{p.codigo}</span> {p.nombre}
                </button>
              </li>
            ))
          )}
        </ul>
      )}
    </div>
  );
}

function Movimientos({ bodegas, recarga }: { bodegas: Bodega[]; recarga: number; alMover: () => void }) {
  const [lista, setLista] = useState<Movimiento[] | null>(null);
  const [bodegaId, setBodegaId] = useState('');
  const [desde, setDesde] = useState('');
  const [hasta, setHasta] = useState('');
  const [error, setError] = useState<string | null>(null);

  const consulta = new URLSearchParams();
  if (bodegaId) consulta.set('bodegaId', bodegaId);
  if (desde) consulta.set('desde', desde);
  if (hasta) consulta.set('hasta', hasta);
  const q = consulta.toString();

  useEffect(() => {
    api
      .get<Movimiento[]>(`/inventario/movimientos${q ? `?${q}` : ''}`)
      .then(setLista)
      .catch((err) => setError(mensajeDeError(err)));
  }, [q, recarga]);

  return (
    <div className="space-y-4">
      {error && <Aviso>{error}</Aviso>}
      <div className="flex flex-wrap items-end gap-2">
        <select className="campo w-52" value={bodegaId} onChange={(e) => setBodegaId(e.target.value)}>
          <option value="">Todas las bodegas</option>
          {bodegas.map((b) => (
            <option key={b.id} value={b.id}>
              {b.nombre}
            </option>
          ))}
        </select>
        <label className="block space-y-1">
          <span className="text-sm text-slate-600">Desde</span>
          <input className="campo w-40" type="date" value={desde} onChange={(e) => setDesde(e.target.value)} />
        </label>
        <label className="block space-y-1">
          <span className="text-sm text-slate-600">Hasta</span>
          <input className="campo w-40" type="date" value={hasta} onChange={(e) => setHasta(e.target.value)} />
        </label>
      </div>
      {!lista ? (
        <Cargando />
      ) : lista.length === 0 ? (
        <p className="text-sm text-slate-500">No hay movimientos{q ? ' con ese filtro' : ''}.</p>
      ) : (
        <TablaMovimientos movimientos={lista} />
      )}
    </div>
  );
}

export function TablaMovimientos({ movimientos, saldos }: { movimientos: (Movimiento & { saldo?: number })[]; saldos?: boolean }) {
  return (
    <div className="tarjeta overflow-x-auto p-0">
      <table className="w-full text-left text-sm">
        <thead className="border-b border-slate-200 bg-slate-50 text-slate-600">
          <tr>
            <th className="px-4 py-2 font-medium">Fecha</th>
            <th className="px-4 py-2 font-medium">Movimiento</th>
            {!saldos && <th className="px-4 py-2 font-medium">Producto</th>}
            <th className="px-4 py-2 font-medium">Bodega</th>
            <th className="px-4 py-2 text-right font-medium">Cantidad</th>
            <th className="px-4 py-2 text-right font-medium">Costo</th>
            {saldos && <th className="px-4 py-2 text-right font-medium">Saldo</th>}
          </tr>
        </thead>
        <tbody>
          {movimientos.map((m) => (
            <tr key={m.id} className="border-b border-slate-100 last:border-0">
              <td className="px-4 py-2 whitespace-nowrap">{formatearDia(m.fecha)}</td>
              <td className="px-4 py-2">
                {m.documentoVentaId || m.documentoCompraId ? (
                  <Link
                    className="text-sky-700 hover:underline"
                    to={m.documentoVentaId ? `/ventas/${m.documentoVentaId}` : `/compras/${m.documentoCompraId}`}
                  >
                    {m.nota ?? m.nombreTipo}
                  </Link>
                ) : (
                  <>
                    {m.nombreTipo}
                    {m.nota && <span className="block text-xs text-slate-500">{m.nota}</span>}
                  </>
                )}
              </td>
              {!saldos && (
                <td className="px-4 py-2">
                  <Link className="text-sky-700 hover:underline" to={`/inventario/kardex/${m.productoId}`}>
                    <span className="font-mono">{m.codigo}</span> {m.producto}
                  </Link>
                </td>
              )}
              <td className="px-4 py-2">{m.bodega}</td>
              <td className={`px-4 py-2 text-right whitespace-nowrap ${m.cantidad < 0 ? 'text-red-700' : 'text-emerald-700'}`}>
                {m.cantidad > 0 ? '+' : ''}
                {formatearCantidad(m.cantidad)}
              </td>
              <td className="px-4 py-2 text-right whitespace-nowrap">{formatearPesos(m.costo)}</td>
              {saldos && <td className="px-4 py-2 text-right whitespace-nowrap">{formatearCantidad(m.saldo ?? 0)}</td>}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function Bodegas({ bodegas, alCambiar }: { bodegas: Bodega[]; alCambiar: () => void }) {
  const { sesion } = useSesion();
  const esAdmin = sesion?.empresaActiva?.rol === 'administrador';
  const [editando, setEditando] = useState<(Omit<Bodega, 'id' | 'direccion'> & { id?: number; direccion: string }) | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [guardando, setGuardando] = useState(false);

  async function guardar(e: FormEvent) {
    e.preventDefault();
    if (!editando) return;
    setGuardando(true);
    setError(null);
    const { id, ...datos } = editando;
    try {
      if (id) await api.put(`/inventario/bodegas/${id}`, datos);
      else await api.post('/inventario/bodegas', datos);
      setEditando(null);
      alCambiar();
    } catch (err) {
      setError(mensajeDeError(err));
    } finally {
      setGuardando(false);
    }
  }

  return (
    <div className="space-y-4">
      {esAdmin && !editando && (
        <button className="boton" onClick={() => setEditando({ codigo: '', nombre: '', direccion: '', activa: true })}>
          Nueva bodega
        </button>
      )}
      {editando && (
        <form onSubmit={guardar} className="tarjeta space-y-4">
          <div className="grid gap-4 sm:grid-cols-[10rem_1fr_1fr]">
            <label className="block space-y-1">
              <span className="text-sm font-medium text-slate-700">Código</span>
              <input
                className="campo"
                required
                maxLength={20}
                value={editando.codigo}
                onChange={(e) => setEditando({ ...editando, codigo: e.target.value.toUpperCase() })}
              />
            </label>
            <label className="block space-y-1">
              <span className="text-sm font-medium text-slate-700">Nombre</span>
              <input className="campo" required maxLength={120} value={editando.nombre} onChange={(e) => setEditando({ ...editando, nombre: e.target.value })} />
            </label>
            <label className="block space-y-1">
              <span className="text-sm font-medium text-slate-700">Dirección</span>
              <input className="campo" maxLength={200} value={editando.direccion} onChange={(e) => setEditando({ ...editando, direccion: e.target.value })} />
            </label>
          </div>
          <Casilla etiqueta="Activa" marcada={editando.activa} cambiar={(v) => setEditando({ ...editando, activa: v })} />
          {error && <Aviso>{error}</Aviso>}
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
      <div className="tarjeta overflow-x-auto p-0">
        <table className="w-full text-left text-sm">
          <thead className="border-b border-slate-200 bg-slate-50 text-slate-600">
            <tr>
              <th className="px-4 py-2 font-medium">Código</th>
              <th className="px-4 py-2 font-medium">Nombre</th>
              <th className="px-4 py-2 font-medium">Dirección</th>
              <th className="px-4 py-2" />
            </tr>
          </thead>
          <tbody>
            {bodegas.map((b) => (
              <tr key={b.id} className={`border-b border-slate-100 last:border-0 ${b.activa ? '' : 'text-slate-400'}`}>
                <td className="px-4 py-2 font-mono">{b.codigo}</td>
                <td className="px-4 py-2">
                  {b.nombre} {!b.activa && <Insignia>Inactiva</Insignia>}
                </td>
                <td className="px-4 py-2">{b.direccion}</td>
                <td className="px-4 py-2 text-right">
                  {esAdmin && (
                    <button
                      className="text-sky-700 hover:underline"
                      onClick={() => {
                        setError(null);
                        setEditando({ ...b, direccion: b.direccion ?? '' });
                      }}
                    >
                      Editar
                    </button>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
