import { useEffect, useMemo, useState, type FormEvent } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { api, ErrorApi, mensajeDeError } from '../../api.ts';
import { useSesion } from '../../sesion.tsx';
import { Aviso, Cargando, Titulo } from '../../components/ui.tsx';
import { BuscarProducto, BuscarTercero, type ProductoElegido, type TerceroElegido } from '../../components/Buscadores.tsx';
import { LINEAS_MAXIMAS, calcularTotales, cantidadEnMilesimas, netoDeLinea } from '../../../../shared/ventas.ts';
import { NOMBRE_DOCUMENTO_COMPRA, TOLERANCIA_IVA, type TipoDocumentoCompra } from '../../../../shared/compras.ts';
import { formatearDia, formatearPesos, hoyIso, sumarDias } from '../../../../shared/formato.ts';
import { formatearRut } from '../../../../shared/rut.ts';
import { puedeRegistrarCompras, type CompraCompleta } from './tipos.ts';

/** Línea en edición. La cantidad va como texto para poder escribir "1," o "0.5". */
interface LineaEditable {
  clave: number;
  productoId: number | null;
  esServicio: boolean;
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
  esServicio: false,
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

/** Lo que devuelve el servidor al leer el XML de una factura del proveedor. */
interface XmlLeido {
  folio: number;
  fecha: string;
  fechaVencimiento: string | null;
  emisor: { rut: string; razonSocial: string; giro: string | null; direccion: string | null; comuna: string | null; ciudad: string | null };
  neto: number;
  exento: number;
  iva: number;
  total: number;
  lineas: { codigo: string | null; descripcion: string; cantidad: number; unidad: string; precioUnitario: number; descuento: number; exento: boolean }[];
  avisos: string[];
  proveedor: (TerceroElegido & { esProveedor: boolean }) | null;
  duplicadoId: number | null;
}

export function NuevaCompra() {
  const { sesion } = useSesion();
  const rol = sesion?.empresaActiva?.rol;
  const navegar = useNavigate();
  const [parametros] = useSearchParams();
  const facturaId = Number(parametros.get('nc')) || null;

  const tipo: TipoDocumentoCompra = facturaId ? 'nota_credito' : 'factura';
  const [factura, setFactura] = useState<CompraCompleta | null>(null);
  const [proveedor, setProveedor] = useState<TerceroElegido | null>(null);
  const [folio, setFolio] = useState('');
  const [fecha, setFecha] = useState(hoyIso());
  const [vencimiento, setVencimiento] = useState<string | null>(null);
  const [bodegas, setBodegas] = useState<{ id: number; nombre: string; activa: boolean }[]>([]);
  const [bodegaId, setBodegaId] = useState<number | null>(null);
  const [motivo, setMotivo] = useState('');
  const [devuelveStock, setDevuelveStock] = useState(true);
  const [ivaPapel, setIvaPapel] = useState<string | null>(null);
  const [observaciones, setObservaciones] = useState('');
  const [lineas, setLineas] = useState<LineaEditable[]>([lineaVacia()]);
  const [cargando, setCargando] = useState(Boolean(facturaId));
  const [error, setError] = useState<{ campo?: string; mensaje: string } | null>(null);
  const [confirmando, setConfirmando] = useState(false);
  const [guardando, setGuardando] = useState(false);
  // Factura leída desde el XML del proveedor: se adjunta a la compra al registrarla.
  const [xml, setXml] = useState<{ archivo: File; leida: XmlLeido } | null>(null);
  const [leyendoXml, setLeyendoXml] = useState(false);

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

  // Una nota de crédito parte de la factura que corrige, con sus mismas líneas.
  useEffect(() => {
    if (!facturaId) return;
    api
      .get<CompraCompleta>(`/compras/${facturaId}`)
      .then((f) => {
        setFactura(f);
        setProveedor({ id: f.terceroId, rut: f.proveedorRut, razonSocial: f.proveedorRazonSocial, plazoPagoDias: 0, activo: true });
        setLineas(
          f.lineas.map((l) => ({
            clave: siguienteClave++,
            productoId: l.productoId,
            esServicio: false,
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
      .finally(() => setCargando(false));
  }, [facturaId]);

  const montos = lineas.map(montoDeLinea);
  const lineasValidas = montos.every((m) => m !== null && m >= 0);
  const calculado = useMemo(() => {
    if (!lineasValidas) return null;
    try {
      return calcularTotales(
        lineas.map((l) => ({ cantidad: leerCantidad(l.cantidad)!, precioUnitario: l.precioUnitario, descuento: l.descuento, exento: l.exento })),
      );
    } catch {
      return null;
    }
  }, [lineas, lineasValidas]);
  const ivaFinal = calculado ? (ivaPapel !== null && ivaPapel.trim() !== '' ? enteroPositivo(ivaPapel) : calculado.iva) : null;
  const totalFinal = calculado && ivaFinal !== null ? calculado.neto + calculado.exento + ivaFinal : null;
  const vencimientoSugerido = tipo === 'factura' && proveedor ? sumarDias(fecha, proveedor.plazoPagoDias) : null;
  const vencimientoFinal = vencimiento ?? vencimientoSugerido;

  if (!puedeRegistrarCompras(rol)) {
    return (
      <div className="max-w-3xl space-y-4">
        <Titulo>Registrar compra</Titulo>
        <Aviso>Solo administración y contabilidad registran compras.</Aviso>
        <Link className="boton-secundario" to="/compras">
          Volver a compras
        </Link>
      </div>
    );
  }
  if (cargando) return <Cargando />;
  if (facturaId && !factura) return <Aviso>{error?.mensaje ?? 'No se encontró la factura'}</Aviso>;

  const disponibleNc = factura ? factura.total - factura.totalNotasCredito : null;
  const cambiarLinea = (clave: number, cambio: Partial<LineaEditable>) =>
    setLineas((ls) => ls.map((l) => (l.clave === clave ? { ...l, ...cambio } : l)));

  function agregarProducto(p: ProductoElegido) {
    setLineas((ls) => {
      const nueva: LineaEditable = {
        ...lineaVacia(),
        productoId: p.id,
        esServicio: p.tipo === 'servicio',
        codigo: p.codigo,
        descripcion: p.nombre,
        unidad: p.unidad,
        exento: p.exento,
      };
      if (ls.length === 1 && !ls[0]!.descripcion && !ls[0]!.precioUnitario) return [nueva];
      return [...ls, nueva];
    });
  }

  async function leerXml(archivo: File) {
    setError(null);
    setLeyendoXml(true);
    try {
      const datos = new FormData();
      datos.append('archivo', archivo);
      const leida = await api.post<XmlLeido>('/compras/leer-xml', datos);
      setXml({ archivo, leida });
      setFolio(String(leida.folio));
      setFecha(leida.fecha);
      setVencimiento(leida.fechaVencimiento);
      setProveedor(leida.proveedor && leida.proveedor.esProveedor && leida.proveedor.activo ? leida.proveedor : null);
      setLineas(
        leida.lineas.map((l) => ({
          clave: siguienteClave++,
          productoId: null,
          esServicio: false,
          codigo: l.codigo ?? '',
          descripcion: l.descripcion,
          cantidad: String(l.cantidad),
          unidad: l.unidad,
          precioUnitario: l.precioUnitario,
          descuento: l.descuento,
          exento: l.exento,
        })),
      );
      const totales = calcularTotales(leida.lineas);
      setIvaPapel(leida.iva !== totales.iva ? String(leida.iva) : null);
    } catch (err) {
      setError({ mensaje: mensajeDeError(err) });
    } finally {
      setLeyendoXml(false);
    }
  }

  async function registrarProveedorDelXml() {
    if (!xml) return;
    const e = xml.leida.emisor;
    setError(null);
    try {
      if (xml.leida.proveedor) {
        // Ya existe en el sistema pero no como proveedor (o está inactivo): se marca y se activa.
        const t = await api.put<TerceroElegido>(`/terceros/${xml.leida.proveedor.id}`, { ...(await api.get<Record<string, unknown>>(`/terceros/${xml.leida.proveedor.id}`)), esProveedor: true, activo: true });
        setProveedor(t);
      } else {
        const t = await api.post<TerceroElegido>('/terceros', {
          rut: e.rut,
          razonSocial: e.razonSocial,
          giro: e.giro ?? undefined,
          direccion: e.direccion ?? undefined,
          comuna: e.comuna ?? undefined,
          ciudad: e.ciudad ?? undefined,
          esProveedor: true,
        });
        setProveedor(t);
      }
    } catch (err) {
      setError({ mensaje: mensajeDeError(err) });
    }
  }

  function revisar(e: FormEvent) {
    e.preventDefault();
    setError(null);
    if (!proveedor) return setError({ campo: 'terceroId', mensaje: 'Elige el proveedor' });
    const n = Number(folio);
    if (!Number.isSafeInteger(n) || n <= 0) return setError({ campo: 'folio', mensaje: 'Escribe el folio que trae el documento' });
    if (tipo === 'nota_credito' && !motivo.trim()) return setError({ campo: 'motivo', mensaje: 'Escribe el motivo de la nota de crédito' });
    if (lineas.some((l) => !l.descripcion.trim())) return setError({ campo: 'lineas', mensaje: 'Cada línea necesita una descripción' });
    if (!calculado || totalFinal === null || ivaFinal === null) {
      return setError({ campo: 'lineas', mensaje: 'Revisa las cantidades (hasta 3 decimales) y que el descuento no supere el monto' });
    }
    if (Math.abs(ivaFinal - calculado.iva) > TOLERANCIA_IVA) {
      return setError({ campo: 'iva', mensaje: `El IVA solo puede diferir en ${TOLERANCIA_IVA} pesos del 19 % del neto (${formatearPesos(calculado.iva)})` });
    }
    if (totalFinal <= 0) return setError({ campo: 'lineas', mensaje: 'El total debe ser mayor que cero' });
    if (disponibleNc !== null && totalFinal > disponibleNc) {
      return setError({ campo: 'lineas', mensaje: `La nota de crédito no puede superar ${formatearPesos(disponibleNc)}, lo que queda por corregir de la factura` });
    }
    if (vencimientoFinal && vencimientoFinal < fecha) return setError({ campo: 'fechaVencimiento', mensaje: 'El vencimiento no puede ser antes de la fecha' });
    setConfirmando(true);
  }

  async function registrar() {
    setGuardando(true);
    setError(null);
    try {
      const doc = await api.post<CompraCompleta>('/compras', {
        tipo,
        folio: Number(folio),
        fecha,
        fechaVencimiento: tipo === 'factura' ? vencimientoFinal : null,
        terceroId: proveedor!.id,
        referenciaId: factura?.id ?? null,
        bodegaId: tipo === 'factura' ? bodegaId : null,
        devuelveStock,
        iva: calculado && ivaFinal !== calculado.iva ? ivaFinal : null,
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
      if (xml) {
        // El XML queda adjunto a la compra. Si falla, la compra ya está registrada y se puede adjuntar después.
        const datos = new FormData();
        datos.append('categoria', 'factura');
        datos.append('descripcion', `XML de la factura N° ${doc.folio} de ${proveedor!.razonSocial}`.slice(0, 500));
        datos.append('entidad', 'documento_compra');
        datos.append('entidadId', String(doc.id));
        datos.append('archivo', xml.archivo);
        await api.post('/documentos', datos).catch(() => undefined);
      }
      navegar(`/compras/${doc.id}`, { replace: true });
    } catch (err) {
      setConfirmando(false);
      setError({ campo: err instanceof ErrorApi ? err.campo : undefined, mensaje: mensajeDeError(err) });
    } finally {
      setGuardando(false);
    }
  }

  const nombre = NOMBRE_DOCUMENTO_COMPRA[tipo];
  const errorDe = (campo: string) => (error?.campo === campo ? <span className="text-sm text-red-600">{error.mensaje}</span> : null);
  const camposConError = ['terceroId', 'folio', 'motivo', 'iva', 'fechaVencimiento'];
  const conProductos = lineas.some((l) => l.productoId && !l.esServicio);

  return (
    <div className="max-w-6xl space-y-6">
      <Titulo descripcion="Copia los datos tal como vienen en el documento del proveedor. Los productos entran a bodega al costo neto de cada línea.">
        {factura ? `${nombre} sobre la factura N° ${factura.folio}` : `Registrar ${nombre.toLowerCase()}`}
      </Titulo>

      {tipo === 'factura' && !confirmando && (
        <div className="tarjeta space-y-3 text-sm">
          <div className="flex flex-wrap items-center gap-3">
            <p className="flex-1 text-slate-700">
              ¿Tienes el XML de la factura electrónica? Súbelo y se llenan el proveedor, el folio, las fechas y las líneas. Revisa todo antes de
              registrar.
            </p>
            <label className="boton-secundario cursor-pointer">
              {leyendoXml ? 'Leyendo…' : xml ? 'Leer otro XML' : 'Cargar desde XML'}
              <input
                type="file"
                className="sr-only"
                accept=".xml,application/xml,text/xml"
                disabled={leyendoXml}
                onChange={(e) => {
                  const archivo = e.target.files?.[0];
                  e.target.value = '';
                  if (archivo) void leerXml(archivo);
                }}
              />
            </label>
          </div>
          {xml && (
            <div className="space-y-2">
              <p className="text-slate-600">
                Leído: factura N° {xml.leida.folio} de {xml.leida.emisor.razonSocial} ({formatearRut(xml.leida.emisor.rut)}), total{' '}
                {formatearPesos(xml.leida.total)}. El XML quedará adjunto a la compra.
              </p>
              {xml.leida.duplicadoId && (
                <Aviso>
                  Esta factura ya está registrada.{' '}
                  <Link className="underline" to={`/compras/${xml.leida.duplicadoId}`}>
                    Ver la compra
                  </Link>
                </Aviso>
              )}
              {!proveedor && (
                <div className="flex flex-wrap items-center gap-3 rounded-md border border-amber-200 bg-amber-50 px-3 py-2">
                  <span className="flex-1">
                    {xml.leida.proveedor ? `${xml.leida.emisor.razonSocial} existe pero no está activo como proveedor.` : `${xml.leida.emisor.razonSocial} no está registrado como proveedor.`}
                  </span>
                  <button type="button" className="boton-secundario" onClick={() => void registrarProveedorDelXml()}>
                    {xml.leida.proveedor ? 'Marcar como proveedor' : 'Registrar con los datos del XML'}
                  </button>
                </div>
              )}
              {xml.leida.avisos.length > 0 && (
                <ul className="list-disc space-y-1 pl-5 text-amber-800">
                  {xml.leida.avisos.map((a) => (
                    <li key={a}>{a}</li>
                  ))}
                </ul>
              )}
              <p className="text-xs text-slate-500">Las líneas llegan sin producto: elige el producto en cada una si la mercadería debe entrar a bodega.</p>
            </div>
          )}
        </div>
      )}

      <form onSubmit={revisar} className="space-y-6">
        <div className="tarjeta grid gap-4 sm:grid-cols-[1fr_10rem_10rem_10rem]">
          <div className="space-y-1">
            <span className="text-sm font-medium text-slate-700">Proveedor</span>
            {proveedor ? (
              <div className="flex items-center gap-3 rounded-md border border-slate-200 bg-slate-50 px-3 py-2 text-sm">
                <span className="flex-1">
                  {proveedor.razonSocial} <span className="text-slate-500">{formatearRut(proveedor.rut)}</span>
                </span>
                {!factura && !confirmando && (
                  <button type="button" className="text-sky-700 hover:underline" onClick={() => setProveedor(null)}>
                    Cambiar
                  </button>
                )}
              </div>
            ) : (
              <BuscarTercero tipo="proveedor" elegir={setProveedor} />
            )}
            {errorDe('terceroId')}
          </div>
          <label className="block space-y-1">
            <span className="text-sm font-medium text-slate-700">Folio</span>
            <input className="campo" inputMode="numeric" required value={folio} disabled={confirmando} onChange={(e) => setFolio(e.target.value.replace(/\D/g, ''))} />
            {errorDe('folio')}
          </label>
          <label className="block space-y-1">
            <span className="text-sm font-medium text-slate-700">Fecha</span>
            <input className="campo" type="date" required value={fecha} disabled={confirmando} onChange={(e) => setFecha(e.target.value)} />
          </label>
          {tipo === 'factura' && (
            <label className="block space-y-1">
              <span className="text-sm font-medium text-slate-700">Vence</span>
              <input
                className="campo"
                type="date"
                value={vencimientoFinal ?? ''}
                disabled={confirmando}
                onChange={(e) => setVencimiento(e.target.value || null)}
              />
              {errorDe('fechaVencimiento')}
              {proveedor && vencimiento === null && (
                <span className="text-xs text-slate-500">Según el plazo del proveedor: {proveedor.plazoPagoDias} días</span>
              )}
            </label>
          )}
        </div>

        {tipo === 'factura' && bodegas.length > 1 && conProductos && (
          <label className="flex flex-wrap items-center gap-3 text-sm">
            <span className="font-medium text-slate-700">Entra a la bodega</span>
            <select className="campo w-56" value={bodegaId ?? ''} disabled={confirmando} onChange={(e) => setBodegaId(Number(e.target.value))}>
              {bodegas.map((b) => (
                <option key={b.id} value={b.id}>
                  {b.nombre}
                </option>
              ))}
            </select>
          </label>
        )}

        {factura && (
          <div className="tarjeta space-y-3">
            <p className="text-sm text-slate-600">
              Corrige la factura N° {factura.folio} del {formatearDia(factura.fecha)}. Queda por corregir{' '}
              <strong>{formatearPesos(disponibleNc ?? 0)}</strong>. Deja solo las líneas y cantidades que trae la nota de crédito.
            </p>
            <label className="block space-y-1">
              <span className="text-sm font-medium text-slate-700">Motivo</span>
              <input
                className="campo"
                maxLength={200}
                placeholder="Ej.: devolución de mercadería, diferencia de precio"
                value={motivo}
                disabled={confirmando}
                onChange={(e) => setMotivo(e.target.value)}
              />
              {errorDe('motivo')}
            </label>
            {factura.bodega && (
              <label className="flex items-center gap-2 text-sm text-slate-700">
                <input type="checkbox" className="h-4 w-4" checked={devuelveStock} disabled={confirmando} onChange={(e) => setDevuelveStock(e.target.checked)} />
                La mercadería sale de {factura.bodega.nombre} de vuelta al proveedor (desmárcalo si es solo una rebaja de precio)
              </label>
            )}
          </div>
        )}

        <div className="tarjeta space-y-4 p-0">
          <div className="flex flex-wrap items-center gap-2 px-6 pt-6">
            <h2 className="font-medium text-slate-900">Detalle</h2>
            {!confirmando && (
              <div className="ml-auto flex flex-wrap gap-2">
                <BuscarProducto elegir={agregarProducto} mostrarPrecio={false} />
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
                  <th className="w-32 px-3 py-2 font-medium">Costo neto</th>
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
                        placeholder="Producto, servicio o gasto"
                        value={l.descripcion}
                        disabled={confirmando}
                        onChange={(e) => cambiarLinea(l.clave, { descripcion: e.target.value })}
                      />
                      {l.codigo && (
                        <span className="text-xs text-slate-500">
                          Código {l.codigo}
                          {l.productoId && !l.esServicio ? ' · entra a bodega' : ''}
                        </span>
                      )}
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
            <dl className="grid w-80 grid-cols-2 items-center gap-y-1 text-sm">
              <dt className="text-slate-600">Neto</dt>
              <dd className="text-right">{calculado ? formatearPesos(calculado.neto) : '—'}</dd>
              <dt className="text-slate-600">Exento</dt>
              <dd className="text-right">{calculado ? formatearPesos(calculado.exento) : '—'}</dd>
              <dt className="text-slate-600">
                IVA 19%
                {calculado && ivaFinal !== calculado.iva && <span className="block text-xs">calculado {formatearPesos(calculado.iva)}</span>}
              </dt>
              <dd className="text-right">
                <input
                  className="campo w-32 text-right"
                  type="number"
                  min={0}
                  step={1}
                  aria-label="IVA del documento"
                  title="Si el documento del proveedor trae otro IVA por unos pesos, escríbelo aquí"
                  value={ivaPapel ?? calculado?.iva ?? ''}
                  disabled={confirmando || !calculado}
                  onChange={(e) => setIvaPapel(e.target.value)}
                />
              </dd>
              <dt className="border-t border-slate-200 pt-1 font-medium text-slate-900">Total</dt>
              <dd className="border-t border-slate-200 pt-1 text-right font-medium text-slate-900">
                {totalFinal !== null ? formatearPesos(totalFinal) : '—'}
              </dd>
            </dl>
          </div>
          {error?.campo === 'iva' && <p className="px-6 pb-4 text-right text-sm text-red-600">{error.mensaje}</p>}
        </div>

        <label className="block space-y-1">
          <span className="text-sm font-medium text-slate-700">Observaciones</span>
          <textarea className="campo" rows={2} maxLength={1000} value={observaciones} disabled={confirmando} onChange={(e) => setObservaciones(e.target.value)} />
        </label>

        {error && !camposConError.includes(error.campo ?? '') && <Aviso>{error.mensaje}</Aviso>}

        {confirmando && totalFinal !== null ? (
          <div className="tarjeta space-y-3 border-sky-200 bg-sky-50">
            <p className="text-sm text-slate-800">
              Vas a registrar la <strong>{nombre.toLowerCase()} N° {folio}</strong> de {proveedor?.razonSocial} por{' '}
              <strong>{formatearPesos(totalFinal)}</strong>, con fecha {formatearDia(fecha)}
              {tipo === 'factura' && vencimientoFinal ? ` y vencimiento el ${formatearDia(vencimientoFinal)}` : ''}.{' '}
              {conProductos && (tipo === 'factura' || devuelveStock)
                ? tipo === 'factura'
                  ? 'Los productos entran a bodega. '
                  : 'Los productos salen de bodega. '
                : ''}
              Si hay un error, se puede anular mientras no tenga pagos.
            </p>
            <div className="flex gap-2">
              <button type="button" className="boton" disabled={guardando} onClick={() => void registrar()}>
                {guardando ? 'Registrando…' : 'Registrar'}
              </button>
              <button type="button" className="boton-secundario" disabled={guardando} onClick={() => setConfirmando(false)}>
                Seguir editando
              </button>
            </div>
          </div>
        ) : (
          <div className="flex gap-2">
            <button className="boton">Revisar y registrar</button>
            <Link className="boton-secundario" to={factura ? `/compras/${factura.id}` : '/compras'}>
              Cancelar
            </Link>
          </div>
        )}
      </form>
    </div>
  );
}
