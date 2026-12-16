import { useState } from 'react';
import { Link } from 'react-router-dom';
import { api, mensajeDeError } from '../../api.ts';
import { Aviso } from '../../components/ui.tsx';
import {
  ESTADOS_REINTENTABLES,
  ESTADOS_VIGENTES,
  NOMBRE_AMBIENTE_DTE,
  NOMBRE_ESTADO_DTE,
  NOMBRE_TIPO_DTE,
  tipoDteDe,
} from '../../../../shared/dte.ts';
import { formatearFecha } from '../../../../shared/formato.ts';
import type { Rol } from '../../../../shared/roles.ts';
import type { DocumentoCompleto } from './tipos.ts';

const COLOR_ESTADO: Record<string, string> = {
  aceptado: 'text-emerald-700',
  aceptado_reparos: 'text-amber-700',
  enviado: 'text-sky-700',
  pendiente: 'text-sky-700',
  rechazado: 'text-red-700',
  error: 'text-red-700',
};

/**
 * Estado de la emisión electrónica de un documento de venta, con los botones para emitir,
 * consultar al SII y descargar el XML y el PDF.
 */
export function PanelDte({ doc, rol, cambiar }: { doc: DocumentoCompleto; rol: Rol | undefined; cambiar: (d: DocumentoCompleto) => void }) {
  const [confirmar, setConfirmar] = useState(false);
  const [trabajando, setTrabajando] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const tipo = tipoDteDe(doc.tipo, doc.neto, doc.exento);
  if (!tipo || doc.estado !== 'emitido') return null;
  const dte = doc.dte;
  const puedeEmitir = rol === 'administrador' || rol === 'ventas' || rol === 'contabilidad';
  const vigente = dte && ESTADOS_VIGENTES.includes(dte.estado);
  const reintentable = !dte || ESTADOS_REINTENTABLES.includes(dte.estado);

  async function hacer(ruta: string) {
    setTrabajando(true);
    setError(null);
    try {
      cambiar(await api.post<DocumentoCompleto>(ruta));
      setConfirmar(false);
    } catch (err) {
      setError(mensajeDeError(err));
    } finally {
      setTrabajando(false);
    }
  }

  return (
    <div className="tarjeta space-y-3 text-sm">
      <div className="flex flex-wrap items-start gap-3">
        <div className="flex-1 space-y-1">
          <p className="font-medium text-slate-900">Facturación electrónica</p>
          {!dte ? (
            <p className="text-slate-600">
              Documento interno: aún no se emite ante el SII. Al emitirlo se crea la {NOMBRE_TIPO_DTE[tipo].toLowerCase()} con su propio
              folio del SII.
            </p>
          ) : (
            <>
              <p>
                {NOMBRE_TIPO_DTE[dte.tipoDte]}
                {dte.folioDte ? ` N° ${dte.folioDte}` : ''} ·{' '}
                <span className={`font-medium ${COLOR_ESTADO[dte.estado] ?? ''}`}>{NOMBRE_ESTADO_DTE[dte.estado]}</span> ·{' '}
                {NOMBRE_AMBIENTE_DTE[dte.ambiente]}
              </p>
              {dte.mensaje && <p className="text-slate-600">{dte.mensaje}</p>}
              <p className="text-xs text-slate-500">
                Actualizado el {formatearFecha(dte.actualizadoEn)}
                {dte.trackId ? ` · Track ID ${dte.trackId}` : ''}
              </p>
            </>
          )}
          <p className="text-xs text-slate-500">
            {dte?.ambiente === 'certificacion'
              ? 'Emitido en el ambiente de pruebas del SII: no tiene validez tributaria.'
              : 'Mientras se trabaje en simulación o en pruebas, los documentos no tienen validez tributaria.'}
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          {dte?.tieneXml && (
            <a className="boton-secundario" href={`/api/ventas/${doc.id}/dte/xml`} download>
              Descargar XML
            </a>
          )}
          {dte?.tienePdf && (
            <a className="boton-secundario" href={`/api/ventas/${doc.id}/dte/pdf`} download>
              PDF del proveedor
            </a>
          )}
          {vigente && (
            <button className="boton-secundario" disabled={trabajando} onClick={() => void hacer(`/ventas/${doc.id}/dte/estado`)}>
              {trabajando ? 'Consultando…' : 'Consultar estado'}
            </button>
          )}
          {puedeEmitir && reintentable && !confirmar && (
            <button className="boton" onClick={() => setConfirmar(true)}>
              {dte ? 'Volver a emitir' : 'Emitir ante el SII'}
            </button>
          )}
        </div>
      </div>
      {confirmar && (
        <div className="flex flex-wrap items-center gap-3 rounded-md border border-sky-200 bg-sky-50 px-4 py-3">
          <p className="flex-1">
            Se enviará con lo que diga la{' '}
            <Link className="text-sky-700 hover:underline" to="/ventas/facturacion">
              configuración de facturación electrónica
            </Link>
            . Una vez emitido, se corrige solo con una nota de crédito.
          </p>
          <button className="boton" disabled={trabajando} onClick={() => void hacer(`/ventas/${doc.id}/dte`)}>
            {trabajando ? 'Emitiendo…' : 'Emitir'}
          </button>
          <button className="boton-secundario" onClick={() => setConfirmar(false)}>
            No emitir
          </button>
        </div>
      )}
      {error && <Aviso>{error}</Aviso>}
    </div>
  );
}
