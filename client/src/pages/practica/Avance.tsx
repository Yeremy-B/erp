import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { api, mensajeDeError } from '../../api.ts';
import { Aviso, Cargando, Insignia } from '../../components/ui.tsx';
import type { AvancePractica, RevisionPractica } from '../../../../shared/tipos.ts';

function fechaCorta(iso: string): string {
  return new Date(iso).toLocaleDateString('es-CL', { day: '2-digit', month: '2-digit', year: 'numeric' });
}

/** Revisión automática del caso: qué cifras ya cuadran con la solución. */
export function TablaAvance({ empresaId, conEsperado }: { empresaId: number; conEsperado: boolean }) {
  const [avance, setAvance] = useState<AvancePractica | null>(null);
  const [error, setError] = useState<string | null>(null);

  const cargar = useCallback(() => {
    setError(null);
    api
      .get<AvancePractica>(`/practica/empresas/${empresaId}/avance`)
      .then(setAvance)
      .catch((err) => setError(mensajeDeError(err)));
  }, [empresaId]);
  useEffect(cargar, [cargar]);

  if (error) return <Aviso>{error}</Aviso>;
  if (!avance) return <Cargando />;

  const grupos = [...new Set(avance.puntos.map((p) => p.grupo))];
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-3">
        <p className="text-sm">
          <span className="font-semibold">
            {avance.correctos} de {avance.total}
          </span>{' '}
          puntos cuadran con la solución
        </p>
        <div className="h-2 w-40 overflow-hidden rounded bg-slate-100" aria-hidden>
          <div className="h-full bg-emerald-500" style={{ width: `${(avance.correctos / Math.max(avance.total, 1)) * 100}%` }} />
        </div>
        <button className="boton-secundario py-1" onClick={cargar}>
          Volver a revisar
        </button>
      </div>
      <div className="overflow-x-auto rounded-md border border-slate-200">
        <table className="w-full text-left text-sm">
          <thead className="border-b border-slate-200 bg-slate-50 text-slate-600">
            <tr>
              <th className="px-3 py-2 font-medium">Punto</th>
              {conEsperado && <th className="px-3 py-2 font-medium">Solución</th>}
              <th className="px-3 py-2 font-medium">Registrado</th>
              <th className="px-3 py-2 font-medium">Estado</th>
            </tr>
          </thead>
          <tbody>
            {grupos.map((g) => (
              <GrupoAvance key={g} grupo={g} puntos={avance.puntos.filter((p) => p.grupo === g)} conEsperado={conEsperado} />
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

function GrupoAvance({
  grupo,
  puntos,
  conEsperado,
}: {
  grupo: string;
  puntos: AvancePractica['puntos'];
  conEsperado: boolean;
}) {
  return (
    <>
      <tr className="bg-slate-50/60">
        <td colSpan={conEsperado ? 4 : 3} className="px-3 pt-3 pb-1 text-xs font-semibold tracking-wide text-slate-500 uppercase">
          {grupo}
        </td>
      </tr>
      {puntos.map((p, i) => (
        <tr key={i} className="border-b border-slate-100 last:border-0">
          <td className="px-3 py-1.5">{p.punto}</td>
          {conEsperado && <td className="px-3 py-1.5 tabular-nums">{p.esperado}</td>}
          <td className="px-3 py-1.5 tabular-nums">{p.registrado}</td>
          <td className="px-3 py-1.5">{p.ok ? <Insignia tono="verde">Cuadra</Insignia> : <Insignia>Pendiente</Insignia>}</td>
        </tr>
      ))}
    </>
  );
}

/** Notas y comentarios del profesor. Quien revisa puede agregar una nueva. */
export function Revisiones({ empresaId, puedeRevisar, alGuardar }: { empresaId: number; puedeRevisar: boolean; alGuardar?: () => void }) {
  const [lista, setLista] = useState<RevisionPractica[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [nota, setNota] = useState('');
  const [comentario, setComentario] = useState('');
  const [enviando, setEnviando] = useState(false);

  const cargar = useCallback(() => {
    api
      .get<RevisionPractica[]>(`/practica/empresas/${empresaId}/revisiones`)
      .then(setLista)
      .catch((err) => setError(mensajeDeError(err)));
  }, [empresaId]);
  useEffect(cargar, [cargar]);

  async function guardar(e: FormEvent) {
    e.preventDefault();
    setEnviando(true);
    setError(null);
    try {
      await api.post(`/practica/empresas/${empresaId}/revisiones`, {
        nota: nota.trim() === '' ? null : Number(nota.replace(',', '.')),
        comentario,
      });
      setNota('');
      setComentario('');
      cargar();
      alGuardar?.();
    } catch (err) {
      setError(mensajeDeError(err));
    } finally {
      setEnviando(false);
    }
  }

  return (
    <div className="space-y-3">
      {error && <Aviso>{error}</Aviso>}
      {!lista ? (
        <Cargando />
      ) : lista.length === 0 ? (
        <p className="text-sm text-slate-500">Todavía no hay revisiones del profesor.</p>
      ) : (
        <ul className="space-y-2">
          {lista.map((r, i) => (
            <li key={r.id ?? i} className="rounded-md border border-slate-200 px-3 py-2 text-sm">
              <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500">
                <span>{fechaCorta(r.fecha)}</span>
                {r.profesor && <span>· {r.profesor}</span>}
                {r.nota !== null && <Insignia tono="azul">Nota {r.nota.toFixed(1).replace('.', ',')}</Insignia>}
              </div>
              <p className="mt-1 whitespace-pre-line">{r.comentario}</p>
            </li>
          ))}
        </ul>
      )}
      {puedeRevisar && (
        <form onSubmit={guardar} className="space-y-2 rounded-md border border-slate-200 p-3">
          <p className="text-sm font-medium">Nueva revisión</p>
          <div className="grid gap-2 sm:grid-cols-[8rem_1fr]">
            <label className="block space-y-1">
              <span className="text-xs text-slate-600">Nota (1,0 a 7,0, opcional)</span>
              <input className="campo" inputMode="decimal" value={nota} onChange={(e) => setNota(e.target.value)} placeholder="6,5" />
            </label>
            <label className="block space-y-1">
              <span className="text-xs text-slate-600">Comentario para el alumno</span>
              <textarea
                className="campo min-h-20"
                required
                maxLength={2000}
                value={comentario}
                onChange={(e) => setComentario(e.target.value)}
              />
            </label>
          </div>
          <button className="boton" disabled={enviando}>
            {enviando ? 'Guardando…' : 'Guardar revisión'}
          </button>
        </form>
      )}
    </div>
  );
}

export { fechaCorta };
