import { useEffect, useMemo, useState, type FormEvent } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { api, ErrorApi, mensajeDeError } from '../../api.ts';
import { useSesion } from '../../sesion.tsx';
import { Aviso, Cargando, Titulo } from '../../components/ui.tsx';
import {
  ACEPTAN_NOTA_CREDITO,
  LINEAS_MAXIMAS,
  NOMBRE_DOCUMENTO_VENTA,
  TIPOS_DOCUMENTO_VENTA,
  calcularTotales,
  cantidadEnMilesimas,
  netoDeLinea,
  type TipoDocumentoVenta,
} from '../../../../shared/ventas.ts';
import { formatearDia, formatearPesos, hoyIso } from '../../../../shared/formato.ts';
import { formatearRut } from '../../../../shared/rut.ts';
import { puedeEmitir, type DocumentoCompleto } from './tipos.ts';

interface Cliente {
  id: number;
  rut: string;
  razonSocial: string;
  plazoPagoDias: number;
  activo: boolean;
}

interface Producto {
  id: number;
  codigo: string;
  nombre: string;
  unidad: string;
  precioNeto: number;
  exento: boolean;
  activo: boolean;
}

/** Línea en edición. La cantidad se guarda como texto para permitir escribir "1," o "0.5". */
interface LineaEditable {
  clave: number;
  productoId: number | null;
  codigo: string;
  descripcion: string;
  cantidad: string;
  unidad: string;
  precioUnitario: number;
  descuento: number;
  exento: boolean;
}

let siguienteClave = 1;
const lineaVacia = (): LineaEditable => ({
  clave: siguienteClave++,
  productoId: null,
  codigo: '',
  descripcion: '',
  cantidad: '1',
  unidad: 'UN',
  precioUnitario: 0,
  descuento: 0,
  exento: false,
});

function leerCantidad(texto: string): number | null {
  const valor = Number(texto.trim().replace(',', '.'));
  if (!Number.isFinite(valor) || valor <= 0) return null;
  return cantidadEnMilesimas(valor) === null ? null : valor;
}

function montoDeLinea(l: LineaEditable): number | null {
  const cantidad = leerCantidad(l.cantidad);
  if (cantidad === null) return null;
  try {
    return netoDeLinea({ cantidad, precioUnitario: l.precioUnitario, descuento: l.descuento });
  } catch {
    return null;
  }
}

const enteroPositivo = (texto: string) => Math.max(0, Math.trunc(Number(texto) || 0));

export function NuevoDocumento() {
  const { sesion } = useSesion();
  const rol = sesion?.empresaActiva?.rol;
  const navegar = useNavigate();
  const [parametros] = useSearchParams();
  const tipoInicial = parametros.get('tipo') as TipoDocumentoVenta | null;
  const desdeId = Number(parametros.get('desde')) || null;

  const [tipo, setTipo] = useState<TipoDocumentoVenta>(
    tipoInicial && TIPOS_DOCUMENTO_VENTA.includes(tipoInicial) ? tipoInicial : 'factura',
  );
  const [fecha, setFecha] = useState(hoyIso());
  const [cliente, setCliente] = useState<Cliente | null>(null);
  const [origen, setOrigen] = useState<DocumentoCompleto | null>(null);
  const [motivo, setMotivo] = useState('');
  const [bodegas, setBodegas] = useState<{ id: number; nombre: string; activa: boolean }[]>([]);
  const [bodegaId, setBodegaId] = useState<number | null>(null);
  const [reingresaStock, setReingresaStock] = useState(true);
  const [observaciones, setObservaciones] = useState('');
  const [lineas, setLineas] = useState<LineaEditable[]>([lineaVacia()]);
  const [cargandoOrigen, setCargandoOrigen] = useState(Boolean(desdeId));
  const [error, setError] = useState<{ campo?: string; mensaje: string } | null>(null);
  const [confirmando, setConfirmando] = useState(false);
  const [emitiendo, setEmitiendo] = useState(false);

  useEffect(() => {
    api
      .get<{ id: number; nombre: string; activa: boolean }[]>('/inventario/bodegas')
      .then((lista) => {
        const activas = lista.filter((b) => b.activa);
        setBodegas(activas);
        setBodegaId((actual) => actual ?? activas[0]?.id ?? null);
      })
      .catch(() => setBodegas([]));
  }, []);

  // Al convertir una cotización o hacer una nota de crédito, se parte del documento de origen.
  useEffect(() => {
    if (!desdeId) return;
    api
      .get<DocumentoCompleto>(`/ventas/${desdeId}`)
      .then((doc) => {
        setOrigen(doc);
        if (doc.terceroId && doc.clienteRut && doc.clienteRazonSocial) {
          setCliente({ id: doc.terceroId, rut: doc.clienteRut, razonSocial: doc.clienteRazonSocial, plazoPagoDias: 0, activo: true });
        }
        setLineas(
          doc.lineas.map((l) => ({
            clave: siguienteClave++,
            productoId: l.productoId,
            codigo: l.codigo ?? '',
            descripcion: l.descripcion,
            cantidad: String(l.cantidad),
            unidad: l.unidad,
            precioUnitario: l.precioUnitario,
            descuento: l.descuento,
            exento: l.exento,
          })),
        );
      })
      .catch((err) => setError({ mensaje: mensajeDeError(err) }))
      .finally(() => setCargandoOrigen(false));
  }, [desdeId]);

  const montos = lineas.map(montoDeLinea);
  const lineasValidas = montos.every((m) => m !== null && m >= 0);
  const totales = useMemo(() => {
    if (!lineasValidas) return null;
    try {
      return calcularTotales(
        lineas.map((l) => ({ cantidad: leerCantidad(l.cantidad)!, precioUnitario: l.precioUnitario, descuento: l.descuento, exento: l.exento })),
      );
    } catch {
      return null;
    }
  }, [lineas, lineasValidas]);

  const tiposPermitidos = origen
    ? origen.tipo === 'cotizacion'
      ? (['factura', 'boleta'] as TipoDocumentoVenta[])
      : (['nota_credito'] as TipoDocumentoVenta[])
    : TIPOS_DOCUMENTO_VENTA.filter((t) => t !== 'nota_credito');

  if (!puedeEmitir(rol, tipo)) {
    return (
      <div className="max-w-3xl space-y-4">
        <Titulo>{NOMBRE_DOCUMENTO_VENTA[tipo]}</Titulo>
        <Aviso>Tu rol no puede emitir este documento.</Aviso>
        <Link className="boton-secundario" to="/ventas">
          Volver a ventas
        </Link>
      </div>
    );
  }
  if (cargandoOrigen) return <Cargando />;
  if (origen && tipo === 'nota_credito' && !ACEPTAN_NOTA_CREDITO.includes(origen.tipo)) {
    return <Aviso>Solo se hacen notas de crédito sobre facturas y boletas.</Aviso>;
  }

  const cambiarLinea = (clave: number, cambio: Partial<LineaEditable>) =>
    setLineas((ls) => ls.map((l) => (l.clave === clave ? { ...l, ...cambio } : l)));

  function agregarProducto(p: Producto) {
    setLineas((ls) => {
      const nueva: LineaEditable = {
        ...lineaVacia(),
        productoId: p.id,
        codigo: p.codigo,
        descripcion: p.nombre,
        unidad: p.unidad,
        precioUnitario: p.precioNeto,
        exento: p.exento,
      };
      // Reemplaza la primera línea si sigue vacía.
      if (ls.length === 1 && !ls[0]!.descripcion && !ls[0]!.precioUnitario) return [nueva];
      return [...ls, nueva];
    });
  }

  function revisar(e: FormEvent) {
    e.preventDefault();
    setError(null);
    if (tipo !== 'boleta' && !cliente) return setError({ campo: 'terceroId', mensaje: 'Elige el cliente' });
    if (tipo === 'nota_credito' && !motivo.trim()) return setError({ campo: 'motivo', mensaje: 'Escribe el motivo de la nota de crédito' });
    if (lineas.some((l) => !l.descripcion.trim())) return setError({ campo: 'lineas', mensaje: 'Cada línea necesita una descripción' });
    if (!lineasValidas || !totales) {
      return setError({ campo: 'lineas', mensaje: 'Revisa las cantidades (hasta 3 decimales) y que el descuento no supere el monto' });
    }
    if (totales.total <= 0 && tipo !== 'cotizacion') return setError({ campo: 'lineas', mensaje: 'El total debe ser mayor que cero' });
    if (tipo === 'nota_credito' && origen && totales.total > origen.saldo) {
      return setError({ campo: 'lineas', mensaje: `La nota de crédito no puede superar ${formatearPesos(origen.saldo)}, lo que queda por corregir` });
    }
    setConfirmando(true);
  }

  async function emitir() {
    setEmitiendo(true);
    setError(null);
    try {
      const doc = await api.post<DocumentoCompleto>('/ventas', {
        tipo,
        fecha,
        terceroId: cliente?.id ?? null,
        referenciaId: origen?.id ?? null,
        bodegaId: tipo === 'factura' || tipo === 'boleta' ? bodegaId : null,
        reingresaStock,
        motivo: motivo.trim() || undefined,
        observaciones: observaciones.trim() || undefined,
        lineas: lineas.map((l) => ({
          productoId: l.productoId ?? undefined,
          codigo: l.codigo.trim() || undefined,
          descripcion: l.descripcion.trim(),
          cantidad: leerCantidad(l.cantidad),
          unidad: l.unidad.trim() || 'UN',
          precioUnitario: l.precioUnitario,
          descuento: l.descuento,
          exento: l.exento,
        })),
      });
      navegar(`/ventas/${doc.id}`, { replace: true });
    } catch (err) {
      setConfirmando(false);
      setError({ campo: err instanceof ErrorApi ? err.campo : undefined, mensaje: mensajeDeError(err) });
    } finally {
      setEmitiendo(false);
    }
  }

  const nombre = NOMBRE_DOCUMENTO_VENTA[tipo];
  return (
    <div className="max-w-6xl space-y-6">
      <Titulo
        descripcion={
          tipo === 'cotizacion'
            ? 'La cotización dura 30 días y después se puede convertir en factura o boleta.'
            : 'Documento interno, sin validez tributaria hasta que el sistema emita ante el SII.'
        }
      >
        {origen
          ? `${nombre} desde ${NOMBRE_DOCUMENTO_VENTA[origen.tipo].toLowerCase()} N° ${origen.folio}`
          : `Nueva ${nombre.toLowerCase()}`}
      </Titulo>

      <form onSubmit={revisar} className="space-y-6">
        <div className="tarjeta grid gap-4 sm:grid-cols-[12rem_10rem_1fr]">
          <label className="block space-y-1">
            <span className="text-sm font-medium text-slate-700">Documento</span>
            <select
              className="campo"
              value={tipo}
              disabled={confirmando || tiposPermitidos.length === 1}
              onChange={(e) => setTipo(e.target.value as TipoDocumentoVenta)}
            >
              {tiposPermitidos.map((t) => (
                <option key={t} value={t}>
                  {NOMBRE_DOCUMENTO_VENTA[t]}
                </option>
              ))}
            </select>
          </label>
          <label className="block space-y-1">
            <span className="text-sm font-medium text-slate-700">Fecha</span>
            <input className="campo" type="date" required value={fecha} disabled={confirmando} onChange={(e) => setFecha(e.target.value)} />
          </label>
          <div className="space-y-1">
            <span className="text-sm font-medium text-slate-700">Cliente{tipo === 'boleta' ? ' (opcional)' : ''}</span>
            {cliente ? (
              <div className="flex items-center gap-3 rounded-md border border-slate-200 bg-slate-50 px-3 py-2 text-sm">
                <span className="flex-1">
                  {cliente.razonSocial} <span className="text-slate-500">{formatearRut(cliente.rut)}</span>
                </span>
                {!origen && !confirmando && (
                  <button type="button" className="text-sky-700 hover:underline" onClick={() => setCliente(null)}>
                    Cambiar
                  </button>
                )}
              </div>
            ) : (
              <BuscarCliente elegir={setCliente} />
            )}
            {error?.campo === 'terceroId' && <p className="text-sm text-red-600">{error.mensaje}</p>}
          </div>
        </div>

        {(tipo === 'factura' || tipo === 'boleta') && bodegas.length > 1 && lineas.some((l) => l.productoId) && (
          <label className="flex flex-wrap items-center gap-3 text-sm">
            <span className="font-medium text-slate-700">Sale de la bodega</span>
            <select className="campo w-56" value={bodegaId ?? ''} disabled={confirmando} onChange={(e) => setBodegaId(Number(e.target.value))}>
              {bodegas.map((b) => (
                <option key={b.id} value={b.id}>
                  {b.nombre}
                </option>
              ))}
            </select>
          </label>
        )}

        {tipo === 'nota_credito' && origen && (
          <div className="tarjeta space-y-3">
            <p className="text-sm text-slate-600">
              Corrige la {origen.nombreTipo.toLowerCase()} N° {origen.folio} del {formatearDia(origen.fecha)}. Queda por corregir{' '}
              <strong>{formatearPesos(origen.saldo)}</strong>. Deja solo las líneas y cantidades que se devuelven o rebajan.
            </p>
            <label className="block space-y-1">
              <span className="text-sm font-medium text-slate-700">Motivo</span>
              <input
                className="campo"
                maxLength={200}
                placeholder="Ej.: devolución de mercadería, error en precio"
                value={motivo}
                disabled={confirmando}
                onChange={(e) => setMotivo(e.target.value)}
              />
              {error?.campo === 'motivo' && <span className="text-sm text-red-600">{error.mensaje}</span>}
            </label>
            {origen.bodega && (
              <label className="flex items-center gap-2 text-sm text-slate-700">
                <input
                  type="checkbox"
                  className="h-4 w-4"
                  checked={reingresaStock}
                  disabled={confirmando}
                  onChange={(e) => setReingresaStock(e.target.checked)}
                />
                La mercadería vuelve a {origen.bodega.nombre} (desmárcalo si es solo una rebaja de precio)
              </label>
            )}
          </div>
        )}

        <div className="tarjeta space-y-4 p-0">
          <div className="flex flex-wrap items-center gap-2 px-6 pt-6">
            <h2 className="font-medium text-slate-900">Detalle</h2>
            {!confirmando && (
              <div className="ml-auto flex flex-wrap gap-2">
                <BuscarProducto elegir={agregarProducto} />
                <button
                  type="button"
                  className="boton-secundario"
                  disabled={lineas.length >= LINEAS_MAXIMAS}
                  onClick={() => setLineas((ls) => [...ls, lineaVacia()])}
                >
                  Línea libre
                </button>
              </div>
            )}
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="border-y border-slate-200 bg-slate-50 text-slate-600">
                <tr>
                  <th className="px-3 py-2 font-medium">Descripción</th>
                  <th className="w-24 px-3 py-2 font-medium">Cantidad</th>
                  <th className="w-20 px-3 py-2 font-medium">Unidad</th>
                  <th className="w-32 px-3 py-2 font-medium">Precio neto</th>
                  <th className="w-28 px-3 py-2 font-medium">Descuento $</th>
                  <th className="w-16 px-3 py-2 font-medium">Exento</th>
                  <th className="w-32 px-3 py-2 text-right font-medium">Monto</th>
                  <th className="w-10" />
                </tr>
              </thead>
              <tbody>
                {lineas.map((l, i) => (
                  <tr key={l.clave} className="border-b border-slate-100 align-top last:border-0">
                    <td className="px-3 py-2">
                      <input
                        className="campo"
                        maxLength={300}
                        placeholder="Producto o servicio"
                        value={l.descripcion}
                        disabled={confirmando}
                        onChange={(e) => cambiarLinea(l.clave, { descripcion: e.target.value })}
                      />
                      {l.codigo && <span className="text-xs text-slate-500">Código {l.codigo}</span>}
                    </td>
                    <td className="px-3 py-2">
                      <input
                        className={`campo ${leerCantidad(l.cantidad) === null ? 'border-red-400' : ''}`}
                        inputMode="decimal"
                        value={l.cantidad}
                        disabled={confirmando}
                        onChange={(e) => cambiarLinea(l.clave, { cantidad: e.target.value })}
                      />
                    </td>
                    <td className="px-3 py-2">
                      <input
                        className="campo"
                        maxLength={20}
                        value={l.unidad}
                        disabled={confirmando}
                        onChange={(e) => cambiarLinea(l.clave, { unidad: e.target.value.toUpperCase() })}
                      />
                    </td>
                    <td className="px-3 py-2">
                      <input
                        className="campo"
                        type="number"
                        min={0}
                        step={1}
                        value={l.precioUnitario}
                        disabled={confirmando}
                        onChange={(e) => cambiarLinea(l.clave, { precioUnitario: enteroPositivo(e.target.value) })}
                      />
                    </td>
                    <td className="px-3 py-2">
                      <input
                        className={`campo ${(montos[i] ?? 0) < 0 ? 'border-red-400' : ''}`}
                        type="number"
                        min={0}
                        step={1}
                        value={l.descuento}
                        disabled={confirmando}
                        onChange={(e) => cambiarLinea(l.clave, { descuento: enteroPositivo(e.target.value) })}
                      />
                    </td>
                    <td className="px-3 py-3">
                      <input
                        type="checkbox"
                        className="h-4 w-4"
                        aria-label="Exento de IVA"
                        checked={l.exento}
                        disabled={confirmando}
                        onChange={(e) => cambiarLinea(l.clave, { exento: e.target.checked })}
                      />
                    </td>
                    <td className="px-3 py-3 text-right whitespace-nowrap">
                      {montos[i] === null || montos[i]! < 0 ? '—' : formatearPesos(montos[i]!)}
                    </td>
                    <td className="px-3 py-2">
                      {!confirmando && lineas.length > 1 && (
                        <button
                          type="button"
                          className="px-2 py-1 text-slate-400 hover:text-red-600"
                          aria-label="Quitar línea"
                          onClick={() => setLineas((ls) => ls.filter((x) => x.clave !== l.clave))}
                        >
                          ✕
                        </button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className="flex justify-end px-6 pb-6">
            <dl className="grid w-72 grid-cols-2 gap-y-1 text-sm">
              <dt className="text-slate-600">Neto</dt>
              <dd className="text-right">{totales ? formatearPesos(totales.neto) : '—'}</dd>
              <dt className="text-slate-600">Exento</dt>
              <dd className="text-right">{totales ? formatearPesos(totales.exento) : '—'}</dd>
              <dt className="text-slate-600">IVA 19%</dt>
              <dd className="text-right">{totales ? formatearPesos(totales.iva) : '—'}</dd>
              <dt className="border-t border-slate-200 pt-1 font-medium text-slate-900">Total</dt>
              <dd className="border-t border-slate-200 pt-1 text-right font-medium text-slate-900">
                {totales ? formatearPesos(totales.total) : '—'}
              </dd>
            </dl>
          </div>
        </div>

        <label className="block space-y-1">
          <span className="text-sm font-medium text-slate-700">Observaciones</span>
          <textarea
            className="campo"
            rows={2}
            maxLength={1000}
            value={observaciones}
            disabled={confirmando}
            onChange={(e) => setObservaciones(e.target.value)}
          />
        </label>

        {error && error.campo !== 'terceroId' && error.campo !== 'motivo' && <Aviso>{error.mensaje}</Aviso>}

        {confirmando && totales ? (
          <div className="tarjeta space-y-3 border-sky-200 bg-sky-50">
            <p className="text-sm text-slate-800">
              Vas a emitir una <strong>{nombre.toLowerCase()}</strong>
              {cliente ? ` a ${cliente.razonSocial}` : ''} por <strong>{formatearPesos(totales.total)}</strong>, con fecha{' '}
              {formatearDia(fecha)}.{' '}
              {tipo === 'cotizacion'
                ? 'Después se puede anular o convertir en venta.'
                : 'Una vez emitida no se edita: si hay un error, se corrige con una nota de crédito.'}
            </p>
            <div className="flex gap-2">
              <button type="button" className="boton" disabled={emitiendo} onClick={() => void emitir()}>
                {emitiendo ? 'Emitiendo…' : `Emitir ${nombre.toLowerCase()}`}
              </button>
              <button type="button" className="boton-secundario" disabled={emitiendo} onClick={() => setConfirmando(false)}>
                Seguir editando
              </button>
            </div>
          </div>
        ) : (
          <div className="flex gap-2">
            <button className="boton">Revisar y emitir</button>
            <Link className="boton-secundario" to={origen ? `/ventas/${origen.id}` : '/ventas'}>
              Cancelar
            </Link>
          </div>
        )}
      </form>
    </div>
  );
}

/** Buscador de clientes activos por razón social o RUT. */
function BuscarCliente({ elegir }: { elegir: (c: Cliente) => void }) {
  const [texto, setTexto] = useState('');
  const [resultados, setResultados] = useState<Cliente[]>([]);
  useEffect(() => {
    const t = setTimeout(() => {
      api
        .get<Cliente[]>(`/terceros?tipo=cliente${texto.trim() ? `&buscar=${encodeURIComponent(texto.trim())}` : ''}`)
        .then((lista) => setResultados(lista.filter((c) => c.activo).slice(0, 8)))
        .catch(() => setResultados([]));
    }, 250);
    return () => clearTimeout(t);
  }, [texto]);
  return (
    <div className="relative">
      <input className="campo" placeholder="Buscar por razón social o RUT" value={texto} onChange={(e) => setTexto(e.target.value)} />
      {texto && (
        <ul className="absolute z-10 mt-1 w-full overflow-hidden rounded-md border border-slate-200 bg-white text-sm shadow-lg">
          {resultados.length === 0 ? (
            <li className="px-3 py-2 text-slate-500">
              Sin resultados.{' '}
              <Link className="text-sky-700 hover:underline" to="/maestros/clientes">
                Crear cliente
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

/** Buscador de productos activos para agregar una línea con su precio. */
function BuscarProducto({ elegir }: { elegir: (p: Producto) => void }) {
  const [texto, setTexto] = useState('');
  const [resultados, setResultados] = useState<Producto[]>([]);
  useEffect(() => {
    if (!texto.trim()) return setResultados([]);
    const t = setTimeout(() => {
      api
        .get<Producto[]>(`/productos?buscar=${encodeURIComponent(texto.trim())}`)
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
                  <span className="whitespace-nowrap">{formatearPesos(p.precioNeto)}</span>
                </button>
              </li>
            ))
          )}
        </ul>
      )}
    </div>
  );
}

