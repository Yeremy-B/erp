import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { Link, useParams } from 'react-router-dom';
import { api, mensajeDeError } from '../../api.ts';
import { Aviso, Cargando, Insignia, Titulo } from '../../components/ui.tsx';
import { NOMBRE_ORIGEN_ASIENTO } from '../../../../shared/contabilidad.ts';
import { formatearDia, formatearFecha, formatearPesos } from '../../../../shared/formato.ts';
import type { AsientoCompleto } from './tipos.ts';

export function DetalleAsiento() {
  const { id } = useParams();
  const [asiento, setAsiento] = useState<AsientoCompleto | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [anulando, setAnulando] = useState(false);
  const [motivo, setMotivo] = useState('');
  const [enviando, setEnviando] = useState(false);

  const cargar = useCallback(() => {
    setError(null);
    api
      .get<AsientoCompleto>(`/contabilidad/asientos/${id}`)
      .then(setAsiento)
      .catch((err) => setError(mensajeDeError(err)));
  }, [id]);
  useEffect(cargar, [cargar]);

  async function anular(e: FormEvent) {
    e.preventDefault();
    setEnviando(true);
    setError(null);
    try {
      setAsiento(await api.post<AsientoCompleto>(`/contabilidad/asientos/${id}/anular`, { motivo }));
      setAnulando(false);
    } catch (err) {
      setError(mensajeDeError(err));
    } finally {
      setEnviando(false);
    }
  }

  if (error && !asiento) return <Aviso>{error}</Aviso>;
  if (!asiento) return <Cargando />;

  const vigente = asiento.estado === 'vigente';
  const centralizado = asiento.origen === 'centralizacion';

  return (
    <div className="max-w-5xl space-y-6">
      <div className="flex flex-wrap items-start gap-3">
        <Titulo descripcion={`${formatearDia(asiento.fecha)} · ${NOMBRE_ORIGEN_ASIENTO[asiento.origen]}`}>
          Asiento N° {asiento.numero} de {asiento.anio} {!vigente && <Insignia>Anulado</Insignia>}
        </Titulo>
        <div className="ml-auto flex flex-wrap gap-2">
          <Link className="boton-secundario" to="/contabilidad">
            Volver al libro diario
          </Link>
          {vigente && !centralizado && (
            <Link className="boton-secundario" to={`/contabilidad/asientos/nuevo?editar=${asiento.id}`}>
              Corregir
            </Link>
          )}
          {vigente && !anulando && (
            <button className="boton-secundario text-red-700" onClick={() => setAnulando(true)}>
              Anular
            </button>
          )}
        </div>
      </div>

      {error && <Aviso>{error}</Aviso>}

      {centralizado && vigente && (
        <Aviso tipo="info">
          Este asiento resume los documentos del mes. Para corregirlo, corrige el documento y vuelve a{' '}
          <Link className="underline" to="/contabilidad?ver=centralizacion">
            centralizar el mes
          </Link>
          .
        </Aviso>
      )}

      {anulando && (
        <form onSubmit={anular} className="tarjeta space-y-3 border-red-200 bg-red-50">
          <p className="text-sm text-red-900">
            El asiento queda en el libro diario como anulado y deja de sumar en el mayor y el balance. Su número no se vuelve a usar.
            {centralizado ? ' Si vuelves a centralizar el mes, se crea un asiento nuevo.' : ''}
          </p>
          <label className="block space-y-1">
            <span className="text-sm text-red-900">Motivo</span>
            <input className="campo" required maxLength={200} value={motivo} onChange={(e) => setMotivo(e.target.value)} />
          </label>
          <div className="flex gap-2">
            <button className="boton bg-red-700 hover:bg-red-800" disabled={enviando}>
              {enviando ? 'Anulando…' : 'Anular asiento'}
            </button>
            <button type="button" className="boton-secundario" onClick={() => setAnulando(false)}>
              No anular
            </button>
          </div>
        </form>
      )}

      {!vigente && asiento.motivoAnulacion && (
        <Aviso tipo="info">
          Anulado{asiento.anuladoEn ? ` el ${formatearDia(asiento.anuladoEn.slice(0, 10))}` : ''}: {asiento.motivoAnulacion}
        </Aviso>
      )}

      <div className="tarjeta">
        <p className="text-slate-900">{asiento.glosa}</p>
        <p className="mt-1 text-xs text-slate-500">
          Creado {asiento.creadoPor ? `por ${asiento.creadoPor} ` : ''}el {formatearFecha(asiento.creadoEn)}
          {asiento.editadoEn ? ` · corregido el ${formatearFecha(asiento.editadoEn)}` : ''}
        </p>
      </div>

      <div className="tarjeta overflow-x-auto p-0">
        <table className="w-full text-left text-sm">
          <thead className="border-b border-slate-200 bg-slate-50 text-slate-600">
            <tr>
              <th className="px-4 py-2 font-medium">Cuenta</th>
              <th className="px-4 py-2 font-medium">Detalle</th>
              <th className="px-4 py-2 text-right font-medium">Debe</th>
              <th className="px-4 py-2 text-right font-medium">Haber</th>
            </tr>
          </thead>
          <tbody>
            {asiento.lineas.map((l) => (
              <tr key={l.id} className="border-b border-slate-100 last:border-0">
                <td className="px-4 py-2">
                  <Link className="text-sky-700 hover:underline" to={`/contabilidad?ver=mayor&cuenta=${l.cuentaId}`}>
                    <span className="text-slate-500">{l.codigo}</span> {l.cuenta}
                  </Link>
                </td>
                <td className="px-4 py-2 text-slate-600">{l.detalle}</td>
                <td className="px-4 py-2 text-right whitespace-nowrap">{l.debe ? formatearPesos(l.debe) : ''}</td>
                <td className="px-4 py-2 text-right whitespace-nowrap">{l.haber ? formatearPesos(l.haber) : ''}</td>
              </tr>
            ))}
          </tbody>
          <tfoot className="border-t border-slate-200 bg-slate-50 font-medium">
            <tr>
              <td className="px-4 py-2" colSpan={2}>
                Totales
              </td>
              <td className="px-4 py-2 text-right whitespace-nowrap">{formatearPesos(asiento.debe)}</td>
              <td className="px-4 py-2 text-right whitespace-nowrap">{formatearPesos(asiento.haber)}</td>
            </tr>
          </tfoot>
        </table>
      </div>
    </div>
  );
}
