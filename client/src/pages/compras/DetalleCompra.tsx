import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import { Link, useParams } from 'react-router-dom';
import { api, ErrorApi, mensajeDeError } from '../../api.ts';
import { useSesion } from '../../sesion.tsx';
import { Aviso, Cargando, Insignia, Titulo } from '../../components/ui.tsx';
import { Pagos } from '../../components/Pagos.tsx';
import { ACEPTAR_ARCHIVOS, TAMANO_MAXIMO, TAMANO_MAXIMO_MB, formatearTamano } from '../../../../shared/documentos.ts';
import { formatearCantidad, formatearDia, formatearPesos } from '../../../../shared/formato.ts';
import { formatearRut } from '../../../../shared/rut.ts';
import { puedeRegistrarCompras, type CompraCompleta } from './tipos.ts';

export function DetalleCompra() {
  const { id } = useParams();
  const { sesion } = useSesion();
  const rol = sesion?.empresaActiva?.rol;
  const [doc, setDoc] = useState<CompraCompleta | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [anulando, setAnulando] = useState(false);
  const [motivoAnulacion, setMotivoAnulacion] = useState('');
  const [enviando, setEnviando] = useState(false);

  const cargar = useCallback(() => {
    setError(null);
    api
      .get<CompraCompleta>(`/compras/${id}`)
      .then(setDoc)
      .catch((err) => setError(mensajeDeError(err)));
  }, [id]);
  useEffect(cargar, [cargar]);

  async function anular(e: FormEvent) {
    e.preventDefault();
    setEnviando(true);
    setError(null);
    try {
      setDoc(await api.post<CompraCompleta>(`/compras/${id}/anular`, { motivo: motivoAnulacion }));
      setAnulando(false);
    } catch (err) {
      setError(mensajeDeError(err));
    } finally {
      setEnviando(false);
    }
  }

  if (error && !doc) return <Aviso>{error}</Aviso>;
  if (!doc) return <Cargando />;

  const registrado = doc.estado === 'registrado';
  const esFactura = doc.tipo === 'factura';
  const gestiona = puedeRegistrarCompras(rol);
  const disponibleNc = doc.total - doc.totalNotasCredito;

  return (
    <div className="max-w-5xl space-y-6">
      <div className="flex flex-wrap items-start gap-3">
        <Titulo
          descripcion={`${doc.proveedorRazonSocial} · ${formatearDia(doc.fecha)}${doc.fechaVencimiento ? ` · vence el ${formatearDia(doc.fechaVencimiento)}` : ''}`}
        >
          {doc.nombreTipo} N° {doc.folio} {!registrado && <Insignia>Anulada</Insignia>}
        </Titulo>
        <div className="ml-auto flex flex-wrap gap-2">
          {gestiona && esFactura && registrado && disponibleNc > 0 && (
            <Link className="boton-secundario" to={`/compras/nueva?nc=${doc.id}`}>
              Registrar nota de crédito
            </Link>
          )}
          {gestiona && registrado && !anulando && (
            <button className="boton-secundario text-red-700" onClick={() => setAnulando(true)}>
              Anular
            </button>
          )}
        </div>
      </div>

      {error && <Aviso>{error}</Aviso>}

      {anulando && (
        <form onSubmit={anular} className="tarjeta space-y-3 border-red-200 bg-red-50">
          <p className="text-sm text-slate-800">
            Anula un documento registrado por error. {esFactura ? 'La factura no debe tener pagos ni notas de crédito vigentes. ' : ''}
            Lo que movió en bodega vuelve atrás al mismo costo.
          </p>
          <div className="flex flex-wrap items-center gap-2">
            <input
              className="campo flex-1"
              required
              maxLength={200}
              placeholder="Motivo de la anulación"
              value={motivoAnulacion}
              onChange={(e) => setMotivoAnulacion(e.target.value)}
            />
            <button className="boton bg-red-700 hover:bg-red-800" disabled={enviando}>
              {enviando ? 'Anulando…' : 'Anular'}
            </button>
            <button type="button" className="boton-secundario" onClick={() => setAnulando(false)}>
              No anular
            </button>
          </div>
        </form>
      )}

      {!registrado && doc.motivoAnulacion && (
        <Aviso tipo="info">
          Anulada{doc.anuladoEn ? ` el ${formatearDia(doc.anuladoEn.slice(0, 10))}` : ''}: {doc.motivoAnulacion}
        </Aviso>
      )}

      {esFactura && registrado && (
        <div className="grid gap-4 sm:grid-cols-4">
          <Cifra titulo="Total" valor={doc.total} />
          <Cifra titulo="Notas de crédito" valor={-doc.totalNotasCredito} />
          <Cifra titulo="Pagado" valor={-doc.totalPagado} />
          <Cifra titulo={doc.saldo < 0 ? 'Saldo a favor' : 'Saldo por pagar'} valor={Math.abs(doc.saldo)} destacado />
        </div>
      )}

      <div className="tarjeta grid gap-4 text-sm sm:grid-cols-2">
        <div>
          <p className="font-medium text-slate-900">Proveedor</p>
          <Link className="text-sky-700 hover:underline" to={`/compras?buscar=${encodeURIComponent(doc.proveedorRut)}`}>
            {doc.proveedorRazonSocial}
          </Link>
          <p className="text-slate-600">RUT {formatearRut(doc.proveedorRut)}</p>
        </div>
        <div className="space-y-1">
          {doc.referencia && (
            <p>
              <span className="text-slate-600">Corrige: </span>
              <Link className="text-sky-700 hover:underline" to={`/compras/${doc.referencia.id}`}>
                Factura N° {doc.referencia.folio}
              </Link>
            </p>
          )}
          {doc.bodega && (
            <p>
              <span className="text-slate-600">{esFactura ? 'Entró a' : 'Salió de'}: </span>
              {doc.bodega.nombre}
            </p>
          )}
          {doc.motivo && (
            <p>
              <span className="text-slate-600">Motivo: </span>
              {doc.motivo}
            </p>
          )}
          {doc.notasCredito.length > 0 && (
            <div>
              <span className="text-slate-600">Notas de crédito: </span>
              {doc.notasCredito.map((n, i) => (
                <span key={n.id} className={n.estado === 'anulado' ? 'text-slate-400' : ''}>
                  {i > 0 && ', '}
                  <Link className="text-sky-700 hover:underline" to={`/compras/${n.id}`}>
                    N° {n.folio}
                  </Link>{' '}
                  ({formatearPesos(n.total)}
                  {n.estado === 'anulado' ? ', anulada' : ''})
                </span>
              ))}
            </div>
          )}
        </div>
      </div>

      <div className="tarjeta overflow-x-auto p-0">
        <table className="w-full text-left text-sm">
          <thead className="border-b border-slate-200 bg-slate-50 text-slate-600">
            <tr>
              <th className="px-4 py-2 font-medium">Descripción</th>
              <th className="px-4 py-2 text-right font-medium">Cantidad</th>
              <th className="px-4 py-2 text-right font-medium">Costo neto</th>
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
            <dt className="text-slate-600">IVA</dt>
            <dd className="text-right">{formatearPesos(doc.iva)}</dd>
            <dt className="border-t border-slate-200 pt-1 font-medium text-slate-900">Total</dt>
            <dd className="border-t border-slate-200 pt-1 text-right font-medium text-slate-900">{formatearPesos(doc.total)}</dd>
          </dl>
        </div>
      </div>

      {esFactura && (
        <Pagos
          titulo="Pagos"
          palabra="pago"
          lista={doc.pagos}
          saldo={doc.saldo}
          puedeRegistrar={gestiona && registrado}
          puedeEliminar={gestiona}
          registrar={async (datos) => setDoc(await api.post<CompraCompleta>(`/compras/${doc.id}/pagos`, datos))}
          eliminar={async (pagoId) => setDoc(await api.delete<CompraCompleta>(`/compras/${doc.id}/pagos/${pagoId}`))}
        />
      )}

      <Adjuntos documentoId={doc.id} folio={doc.folio} proveedor={doc.proveedorRazonSocial} />

      {doc.observaciones && (
        <div className="tarjeta text-sm">
          <p className="font-medium text-slate-900">Observaciones</p>
          <p className="whitespace-pre-line text-slate-700">{doc.observaciones}</p>
        </div>
      )}

      <Link className="text-sm text-sky-700 hover:underline" to="/compras">
        ← Volver a compras
      </Link>
    </div>
  );
}

function Cifra({ titulo, valor, destacado = false }: { titulo: string; valor: number; destacado?: boolean }) {
  return (
    <div className={`tarjeta py-3 ${destacado ? 'border-sky-200 bg-sky-50' : ''}`}>
      <p className="text-xs text-slate-600">{titulo}</p>
      <p className={`text-lg ${destacado ? 'font-semibold text-slate-900' : 'text-slate-800'}`}>
        {valor < 0 ? '−' : ''}
        {formatearPesos(Math.abs(valor))}
      </p>
    </div>
  );
}

interface Adjunto {
  id: number;
  nombre: string;
  tamano: number;
  subidoEn: string;
}

/** El PDF o XML del proveedor, guardado en Documentos y ligado a esta compra. */
function Adjuntos({ documentoId, folio, proveedor }: { documentoId: number; folio: number; proveedor: string }) {
  const [lista, setLista] = useState<Adjunto[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [subiendo, setSubiendo] = useState(false);
  const entrada = useRef<HTMLInputElement>(null);

  const cargar = useCallback(() => {
    api
      .get<Adjunto[]>(`/documentos?entidad=documento_compra&entidadId=${documentoId}`)
      .then(setLista)
      .catch((err) => setError(mensajeDeError(err)));
  }, [documentoId]);
  useEffect(cargar, [cargar]);

  async function subir(archivo: File) {
    setError(null);
    if (archivo.size > TAMANO_MAXIMO) return setError(`El archivo supera los ${TAMANO_MAXIMO_MB} MB`);
    const datos = new FormData();
    datos.append('categoria', 'factura');
    datos.append('descripcion', `Documento N° ${folio} de ${proveedor}`.slice(0, 500));
    datos.append('entidad', 'documento_compra');
    datos.append('entidadId', String(documentoId));
    datos.append('archivo', archivo);
    setSubiendo(true);
    try {
      await api.post('/documentos', datos);
      cargar();
    } catch (err) {
      setError(err instanceof ErrorApi ? err.message : mensajeDeError(err));
    } finally {
      setSubiendo(false);
      if (entrada.current) entrada.current.value = '';
    }
  }

  return (
    <div className="tarjeta space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        <h2 className="font-medium text-slate-900">Archivos del proveedor</h2>
        <label className="boton-secundario ml-auto cursor-pointer">
          {subiendo ? 'Subiendo…' : 'Adjuntar PDF o XML'}
          <input
            ref={entrada}
            type="file"
            className="sr-only"
            accept={ACEPTAR_ARCHIVOS}
            disabled={subiendo}
            onChange={(e) => e.target.files?.[0] && void subir(e.target.files[0])}
          />
        </label>
      </div>
      {error && <Aviso>{error}</Aviso>}
      {!lista ? (
        <Cargando />
      ) : lista.length === 0 ? (
        <p className="text-sm text-slate-500">Sin archivos. Adjunta el PDF o el XML que te envió el proveedor para tenerlo a mano.</p>
      ) : (
        <ul className="divide-y divide-slate-100 text-sm">
          {lista.map((a) => (
            <li key={a.id} className="flex items-center gap-3 py-2">
              <a className="text-sky-700 hover:underline" href={`/api/documentos/${a.id}/descargar`}>
                {a.nombre}
              </a>
              <span className="text-slate-500">{formatearTamano(a.tamano)}</span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
