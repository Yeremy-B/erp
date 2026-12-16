import { useCallback, useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { api, mensajeDeError } from '../../api.ts';
import { useSesion } from '../../sesion.tsx';
import { Aviso, Cargando, Insignia, Titulo } from '../../components/ui.tsx';
import { ACEPTAN_NOTA_CREDITO, NOMBRE_DOCUMENTO_VENTA } from '../../../../shared/ventas.ts';
import { formatearCantidad, formatearDia, formatearPesos } from '../../../../shared/formato.ts';
import { formatearRut } from '../../../../shared/rut.ts';
import { Pagos } from '../../components/Pagos.tsx';
import { puedeEmitir, type DocumentoCompleto } from './tipos.ts';
import { PanelDte } from './PanelDte.tsx';

export function DetalleDocumento() {
  const { id } = useParams();
  const { sesion } = useSesion();
  const rol = sesion?.empresaActiva?.rol;
  const [doc, setDoc] = useState<DocumentoCompleto | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [confirmarAnular, setConfirmarAnular] = useState(false);
  const [anulando, setAnulando] = useState(false);

  const cargar = useCallback(() => {
    setError(null);
    api
      .get<DocumentoCompleto>(`/ventas/${id}`)
      .then(setDoc)
      .catch((err) => setError(mensajeDeError(err)));
  }, [id]);
  useEffect(cargar, [cargar]);

  async function anular() {
    setAnulando(true);
    try {
      setDoc(await api.post<DocumentoCompleto>(`/ventas/${id}/anular`));
      setConfirmarAnular(false);
    } catch (err) {
      setError(mensajeDeError(err));
    } finally {
      setAnulando(false);
    }
  }

  if (error && !doc) return <Aviso>{error}</Aviso>;
  if (!doc) return <Cargando />;

  const emitido = doc.estado === 'emitido';
  const esCotizacion = doc.tipo === 'cotizacion';
  const yaConvertida = doc.derivados.some((d) => d.tipo !== 'nota_credito');
  const puedeConvertir = esCotizacion && emitido && !yaConvertida && puedeEmitir(rol, 'factura');
  const puedeAnular = esCotizacion && emitido && (rol === 'administrador' || rol === 'ventas');
  const puedeNotaCredito = ACEPTAN_NOTA_CREDITO.includes(doc.tipo) && doc.saldo > 0 && puedeEmitir(rol, 'nota_credito');

  return (
    <div className="max-w-5xl space-y-6">
      <div className="flex flex-wrap items-start gap-3">
        <Titulo descripcion={`Emitido el ${formatearDia(doc.fecha)}${doc.fechaVencimiento ? `, ${esCotizacion ? 'válido' : 'vence'} hasta el ${formatearDia(doc.fechaVencimiento)}` : ''}`}>
          {doc.nombreTipo} N° {doc.folio} {!emitido && <Insignia>Anulada</Insignia>}
          {doc.dte?.folioDte && doc.dte.estado !== 'error' && <Insignia tono="azul">Folio SII {doc.dte.folioDte}</Insignia>}
        </Titulo>
        <div className="ml-auto flex flex-wrap gap-2">
          <a className="boton-secundario" href={`/api/ventas/${doc.id}/pdf?ver=1`} target="_blank" rel="noopener">
            Ver PDF
          </a>
          <a className="boton-secundario" href={`/api/ventas/${doc.id}/pdf`} download>
            Descargar PDF
          </a>
          {puedeConvertir && (
            <Link className="boton" to={`/ventas/nuevo?tipo=factura&desde=${doc.id}`}>
              Convertir en venta
            </Link>
          )}
          {puedeNotaCredito && (
            <Link className="boton-secundario" to={`/ventas/nuevo?tipo=nota_credito&desde=${doc.id}`}>
              Emitir nota de crédito
            </Link>
          )}
          {puedeAnular && !confirmarAnular && (
            <button className="boton-secundario text-red-700" onClick={() => setConfirmarAnular(true)}>
              Anular cotización
            </button>
          )}
        </div>
      </div>

      {error && <Aviso>{error}</Aviso>}

      {confirmarAnular && (
        <div className="tarjeta flex flex-wrap items-center gap-3 border-red-200 bg-red-50">
          <p className="flex-1 text-sm text-slate-800">La cotización quedará anulada y no se podrá convertir en venta. El folio no se reutiliza.</p>
          <button className="boton bg-red-700 hover:bg-red-800" disabled={anulando} onClick={() => void anular()}>
            {anulando ? 'Anulando…' : 'Anular'}
          </button>
          <button className="boton-secundario" onClick={() => setConfirmarAnular(false)}>
            No anular
          </button>
        </div>
      )}

      <PanelDte doc={doc} rol={rol} cambiar={setDoc} />

      <div className="tarjeta grid gap-4 text-sm sm:grid-cols-2">
        <div>
          <p className="font-medium text-slate-900">Cliente</p>
          {doc.clienteRazonSocial ? (
            <>
              <p>{doc.clienteRazonSocial}</p>
              {doc.clienteRut && <p className="text-slate-600">RUT {formatearRut(doc.clienteRut)}</p>}
              {doc.clienteGiro && <p className="text-slate-600">{doc.clienteGiro}</p>}
              {doc.clienteDireccion && (
                <p className="text-slate-600">{[doc.clienteDireccion, doc.clienteComuna, doc.clienteCiudad].filter(Boolean).join(', ')}</p>
              )}
            </>
          ) : (
            <p className="text-slate-500">Sin cliente</p>
          )}
        </div>
        <div className="space-y-1">
          {doc.referencia && (
            <p>
              <span className="text-slate-600">{doc.tipo === 'nota_credito' ? 'Corrige' : 'Viene de'}: </span>
              <Link className="text-sky-700 hover:underline" to={`/ventas/${doc.referencia.id}`}>
                {NOMBRE_DOCUMENTO_VENTA[doc.referencia.tipo]} N° {doc.referencia.folio}
              </Link>
            </p>
          )}
          {doc.bodega && (
            <p>
              <span className="text-slate-600">{doc.tipo === 'nota_credito' ? 'Vuelve a' : 'Sale de'}: </span>
              {doc.bodega.nombre}
            </p>
          )}
          {doc.motivo && (
            <p>
              <span className="text-slate-600">Motivo: </span>
              {doc.motivo}
            </p>
          )}
          {doc.derivados.length > 0 && (
            <div>
              <span className="text-slate-600">{esCotizacion ? 'Convertida en' : 'Notas de crédito'}: </span>
              {doc.derivados.map((d, i) => (
                <span key={d.id}>
                  {i > 0 && ', '}
                  <Link className="text-sky-700 hover:underline" to={`/ventas/${d.id}`}>
                    {NOMBRE_DOCUMENTO_VENTA[d.tipo]} N° {d.folio}
                  </Link>{' '}
                  ({formatearPesos(d.total)})
                </span>
              ))}
            </div>
          )}
          {ACEPTAN_NOTA_CREDITO.includes(doc.tipo) && doc.saldo !== doc.total && (
            <p>
              <span className="text-slate-600">Total después de notas de crédito: </span>
              {formatearPesos(doc.saldo)}
            </p>
          )}
        </div>
      </div>

      <div className="tarjeta overflow-x-auto p-0">
        <table className="w-full text-left text-sm">
          <thead className="border-b border-slate-200 bg-slate-50 text-slate-600">
            <tr>
              <th className="px-4 py-2 font-medium">Descripción</th>
              <th className="px-4 py-2 text-right font-medium">Cantidad</th>
              <th className="px-4 py-2 text-right font-medium">Precio</th>
              <th className="px-4 py-2 text-right font-medium">Descuento</th>
              <th className="px-4 py-2 text-right font-medium">Monto</th>
            </tr>
          </thead>
          <tbody>
            {doc.lineas.map((l) => (
              <tr key={l.id} className="border-b border-slate-100 last:border-0">
                <td className="px-4 py-2">
                  {l.codigo && <span className="mr-2 font-mono text-slate-500">{l.codigo}</span>}
                  {l.descripcion} {l.exento && <Insignia tono="verde">Exento</Insignia>}
                </td>
                <td className="px-4 py-2 text-right whitespace-nowrap">
                  {formatearCantidad(l.cantidad)} {l.unidad}
                </td>
                <td className="px-4 py-2 text-right whitespace-nowrap">{formatearPesos(l.precioUnitario)}</td>
                <td className="px-4 py-2 text-right whitespace-nowrap">{l.descuento ? formatearPesos(l.descuento) : ''}</td>
                <td className="px-4 py-2 text-right whitespace-nowrap">{formatearPesos(l.monto)}</td>
              </tr>
            ))}
          </tbody>
        </table>
        <div className="flex justify-end border-t border-slate-200 px-6 py-4">
          <dl className="grid w-72 grid-cols-2 gap-y-1 text-sm">
            <dt className="text-slate-600">Neto</dt>
            <dd className="text-right">{formatearPesos(doc.neto)}</dd>
            <dt className="text-slate-600">Exento</dt>
            <dd className="text-right">{formatearPesos(doc.exento)}</dd>
            <dt className="text-slate-600">IVA 19%</dt>
            <dd className="text-right">{formatearPesos(doc.iva)}</dd>
            <dt className="border-t border-slate-200 pt-1 font-medium text-slate-900">Total</dt>
            <dd className="border-t border-slate-200 pt-1 text-right font-medium text-slate-900">{formatearPesos(doc.total)}</dd>
          </dl>
        </div>
      </div>

      {doc.tipo === 'factura' && emitido && (
        <Pagos
          titulo={`Cobros · por cobrar ${formatearPesos(Math.max(doc.porCobrar, 0))}`}
          palabra="cobro"
          lista={doc.cobros}
          saldo={doc.porCobrar}
          puedeRegistrar={Boolean(rol)}
          puedeEliminar={rol === 'administrador' || rol === 'contabilidad'}
          registrar={async (datos) => setDoc(await api.post<DocumentoCompleto>(`/ventas/${doc.id}/cobros`, datos))}
          eliminar={async (cobroId) => setDoc(await api.delete<DocumentoCompleto>(`/ventas/${doc.id}/cobros/${cobroId}`))}
        />
      )}
      {doc.tipo === 'boleta' && (
        <p className="text-sm text-slate-500">Las boletas se consideran cobradas al emitirse.</p>
      )}

      {doc.observaciones && (
        <div className="tarjeta text-sm">
          <p className="font-medium text-slate-900">Observaciones</p>
          <p className="whitespace-pre-line text-slate-700">{doc.observaciones}</p>
        </div>
      )}

      <Link className="text-sm text-sky-700 hover:underline" to="/ventas">
        ← Volver a ventas
      </Link>
    </div>
  );
}
