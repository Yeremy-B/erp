import { useState, type FormEvent } from 'react';
import { mensajeDeError } from '../api.ts';
import { Aviso } from './ui.tsx';
import { MEDIOS_PAGO, NOMBRE_MEDIO_PAGO, type MedioPago } from '../../../shared/ventas.ts';
import { formatearDia, formatearPesos, hoyIso } from '../../../shared/formato.ts';

export interface MovimientoDePago {
  id: number;
  fecha: string;
  monto: number;
  medio: MedioPago;
  referencia: string | null;
}

export interface DatosDePago {
  fecha: string;
  monto: number;
  medio: MedioPago;
  referencia?: string;
}

/**
 * Pagos a proveedores y cobros a clientes: la lista de lo registrado y el formulario para
 * agregar uno sin pasar del saldo.
 */
export function Pagos({
  titulo,
  palabra,
  lista,
  saldo,
  puedeRegistrar,
  puedeEliminar,
  registrar,
  eliminar,
}: {
  titulo: string;
  /** "pago" o "cobro", para los mensajes. */
  palabra: string;
  lista: MovimientoDePago[];
  saldo: number;
  puedeRegistrar: boolean;
  puedeEliminar: boolean;
  registrar: (datos: DatosDePago) => Promise<void>;
  eliminar: (id: number) => Promise<void>;
}) {
  const [fecha, setFecha] = useState(hoyIso());
  const [monto, setMonto] = useState('');
  const [medio, setMedio] = useState<MedioPago>('transferencia');
  const [referencia, setReferencia] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [enviando, setEnviando] = useState(false);
  const formulario = puedeRegistrar && saldo > 0;

  async function enviar(e: FormEvent) {
    e.preventDefault();
    setError(null);
    const valor = Math.trunc(Number(monto));
    if (!valor || valor <= 0) return setError('Escribe el monto en pesos');
    if (valor > saldo) return setError(`El ${palabra} no puede superar el saldo de ${formatearPesos(saldo)}`);
    setEnviando(true);
    try {
      await registrar({ fecha, monto: valor, medio, referencia: referencia.trim() || undefined });
      setMonto('');
      setReferencia('');
    } catch (err) {
      setError(mensajeDeError(err));
    } finally {
      setEnviando(false);
    }
  }

  async function quitar(id: number) {
    setError(null);
    try {
      await eliminar(id);
    } catch (err) {
      setError(mensajeDeError(err));
    }
  }

  return (
    <div className="tarjeta space-y-4">
      <h2 className="font-medium text-slate-900">{titulo}</h2>
      {lista.length === 0 ? (
        <p className="text-sm text-slate-500">Aún no hay {palabra}s registrados.</p>
      ) : (
        <table className="w-full text-left text-sm">
          <thead className="text-slate-600">
            <tr>
              <th className="py-1 font-medium">Fecha</th>
              <th className="py-1 font-medium">Medio</th>
              <th className="py-1 font-medium">Referencia</th>
              <th className="py-1 text-right font-medium">Monto</th>
              <th className="w-24" />
            </tr>
          </thead>
          <tbody>
            {lista.map((p) => (
              <tr key={p.id} className="border-t border-slate-100">
                <td className="py-2">{formatearDia(p.fecha)}</td>
                <td className="py-2">{NOMBRE_MEDIO_PAGO[p.medio]}</td>
                <td className="py-2 text-slate-600">{p.referencia ?? ''}</td>
                <td className="py-2 text-right">{formatearPesos(p.monto)}</td>
                <td className="py-2 text-right">
                  {puedeEliminar && (
                    <BotonConfirmar texto="Eliminar" confirmar={`¿Eliminar el ${palabra} de ${formatearPesos(p.monto)}?`} accion={() => void quitar(p.id)} />
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {formulario && (
        <form onSubmit={enviar} className="grid gap-3 border-t border-slate-200 pt-4 sm:grid-cols-[9rem_9rem_10rem_1fr_auto] sm:items-end">
          <label className="block space-y-1">
            <span className="text-sm text-slate-600">Fecha</span>
            <input className="campo" type="date" required value={fecha} onChange={(e) => setFecha(e.target.value)} />
          </label>
          <label className="block space-y-1">
            <span className="text-sm text-slate-600">Monto</span>
            <input className="campo" type="number" min={1} step={1} placeholder={String(saldo)} value={monto} onChange={(e) => setMonto(e.target.value)} />
          </label>
          <label className="block space-y-1">
            <span className="text-sm text-slate-600">Medio</span>
            <select className="campo" value={medio} onChange={(e) => setMedio(e.target.value as MedioPago)}>
              {MEDIOS_PAGO.map((m) => (
                <option key={m} value={m}>
                  {NOMBRE_MEDIO_PAGO[m]}
                </option>
              ))}
            </select>
          </label>
          <label className="block space-y-1">
            <span className="text-sm text-slate-600">N° de transferencia o cheque</span>
            <input className="campo" maxLength={60} value={referencia} onChange={(e) => setReferencia(e.target.value)} />
          </label>
          <div className="flex gap-2">
            <button type="button" className="boton-secundario" onClick={() => setMonto(String(saldo))}>
              Todo
            </button>
            <button className="boton" disabled={enviando}>
              {enviando ? 'Guardando…' : `Registrar ${palabra}`}
            </button>
          </div>
        </form>
      )}
      {error && <Aviso>{error}</Aviso>}
    </div>
  );
}

export function BotonConfirmar({ texto, confirmar, accion }: { texto: string; confirmar: string; accion: () => void }) {
  const [preguntando, setPreguntando] = useState(false);
  if (!preguntando) {
    return (
      <button className="text-sm text-slate-500 hover:text-red-700" onClick={() => setPreguntando(true)}>
        {texto}
      </button>
    );
  }
  return (
    <span className="inline-flex items-center gap-2 text-sm">
      <span className="sr-only">{confirmar}</span>
      <button className="text-red-700 hover:underline" title={confirmar} onClick={accion}>
        Sí, {texto.toLowerCase()}
      </button>
      <button className="text-slate-500 hover:underline" onClick={() => setPreguntando(false)}>
        No
      </button>
    </span>
  );
}
