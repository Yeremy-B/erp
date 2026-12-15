import { useEffect, useState, type FormEvent } from 'react';
import { Link, useParams } from 'react-router-dom';
import { api, mensajeDeError } from '../../api.ts';
import { Aviso, Campo, Cargando, Casilla, Titulo } from '../../components/ui.tsx';
import { formatearDia, formatearPesos } from '../../../../shared/formato.ts';
import { formatearRut } from '../../../../shared/rut.ts';
import { CAUSALES_TERMINO, causalTermino } from '../../../../shared/rrhh.ts';
import type { CalculoFiniquito } from '../../../../shared/remuneraciones.ts';

interface Sugerencia {
  trabajador: { id: number; nombre: string; rut: string; fechaIngreso: string; motivoTermino: string | null };
  fechaTermino: string;
  causal: number | null;
  contrato: { id: number; tipo: string; cargo: string } | null;
  remuneracion: { total: number; partes: { concepto: string; monto: number }[] };
  diasFeriado: number;
  uf: number;
  origenUf: string;
  ultimoFiniquito: { id: number; subidoEn: string } | null;
}

interface Concepto {
  nombre: string;
  monto: string;
}

const aNumero = (s: string) => Number(s.trim().replace(/\./g, '').replace(',', '.'));
const aTexto = (n: number) => String(n).replace('.', ',');

/** Finiquito de un trabajador desvinculado: calcula indemnizaciones y feriado, y genera el PDF para firmar. */
export function Finiquito() {
  const { id } = useParams();
  const [base, setBase] = useState<Sugerencia | null>(null);
  const [causal, setCausal] = useState('');
  const [avisoDado, setAvisoDado] = useState(false);
  const [remuneracion, setRemuneracion] = useState('');
  const [diasFeriado, setDiasFeriado] = useState('');
  const [haberes, setHaberes] = useState<Concepto[]>([]);
  const [descuentos, setDescuentos] = useState<Concepto[]>([]);
  const [calculo, setCalculo] = useState<CalculoFiniquito | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [documentoId, setDocumentoId] = useState<number | null>(null);
  const [ocupado, setOcupado] = useState(false);

  useEffect(() => {
    api
      .get<Sugerencia>(`/remuneraciones/finiquitos/${id}`)
      .then((s) => {
        setBase(s);
        setCausal(s.causal ? String(s.causal) : '');
        setRemuneracion(String(s.remuneracion.total || ''));
        setDiasFeriado(aTexto(s.diasFeriado));
        setDocumentoId(s.ultimoFiniquito?.id ?? null);
      })
      .catch((err) => setError(mensajeDeError(err)));
  }, [id]);

  const datos = () => ({
    causal: Number(causal),
    avisoPrevioDado: avisoDado,
    remuneracion: aNumero(remuneracion),
    diasFeriado: aNumero(diasFeriado || '0'),
    otrosHaberes: haberes.filter((h) => h.nombre.trim()).map((h) => ({ nombre: h.nombre, monto: aNumero(h.monto) || 0 })),
    descuentos: descuentos.filter((d) => d.nombre.trim()).map((d) => ({ nombre: d.nombre, monto: aNumero(d.monto) || 0 })),
  });

  async function calcular(e?: FormEvent) {
    e?.preventDefault();
    setError(null);
    try {
      setCalculo(await api.post<CalculoFiniquito>(`/remuneraciones/finiquitos/${id}/calcular`, datos()));
    } catch (err) {
      setError(mensajeDeError(err));
    }
  }

  async function generar() {
    setError(null);
    setOcupado(true);
    try {
      const r = await api.post<{ documentoId: number; calculo: CalculoFiniquito }>(`/remuneraciones/finiquitos/${id}`, datos());
      setCalculo(r.calculo);
      setDocumentoId(r.documentoId);
    } catch (err) {
      setError(mensajeDeError(err));
    } finally {
      setOcupado(false);
    }
  }

  if (!base) return error ? <Aviso>{error}</Aviso> : <Cargando />;
  const elegida = causalTermino(Number(causal));

  const listaConceptos = (titulo: string, lista: Concepto[], cambiar: (l: Concepto[]) => void) => (
    <div className="space-y-2">
      <p className="text-sm font-medium text-slate-700">{titulo}</p>
      {lista.map((c, i) => (
        <div key={i} className="flex gap-2">
          <input className="campo" placeholder="Concepto" maxLength={60} value={c.nombre} onChange={(e) => cambiar(lista.map((x, k) => (k === i ? { ...x, nombre: e.target.value } : x)))} />
          <input className="campo w-36" inputMode="numeric" placeholder="Monto" value={c.monto} onChange={(e) => cambiar(lista.map((x, k) => (k === i ? { ...x, monto: e.target.value } : x)))} />
          <button type="button" className="boton-secundario" onClick={() => cambiar(lista.filter((_, k) => k !== i))}>
            Quitar
          </button>
        </div>
      ))}
      <button type="button" className="text-sm text-sky-700 hover:underline" onClick={() => cambiar([...lista, { nombre: '', monto: '' }])}>
        + Agregar
      </button>
    </div>
  );

  return (
    <div className="max-w-4xl space-y-6">
      <Titulo
        descripcion={
          <>
            {base.trabajador.nombre} · RUT {formatearRut(base.trabajador.rut)} · trabajó del {formatearDia(base.trabajador.fechaIngreso)} al{' '}
            {formatearDia(base.fechaTermino)}. <Link className="text-sky-700 hover:underline" to={`/rrhh/${base.trabajador.id}`}>Volver a la ficha</Link>
          </>
        }
      >
        Finiquito
      </Titulo>

      <form className="tarjeta space-y-4" onSubmit={(e) => void calcular(e)}>
        <label className="block space-y-1">
          <span className="text-sm font-medium text-slate-700">Causal de término</span>
          <select className="campo" required value={causal} onChange={(e) => setCausal(e.target.value)}>
            <option value="">Elige la causal</option>
            {CAUSALES_TERMINO.map((c) => (
              <option key={c.codigo} value={c.codigo}>
                {c.articulo}: {c.nombre}
              </option>
            ))}
          </select>
          {base.trabajador.motivoTermino && <span className="text-xs text-slate-500">En la ficha: {base.trabajador.motivoTermino}</span>}
        </label>
        {elegida?.indemniza && (
          <Casilla etiqueta="Se avisó al trabajador con 30 días de anticipación (no se paga el mes de aviso)" marcada={avisoDado} cambiar={setAvisoDado} />
        )}
        <div className="grid gap-3 sm:grid-cols-2">
          <Campo
            etiqueta="Última remuneración mensual"
            required
            inputMode="numeric"
            value={remuneracion}
            onChange={(e) => setRemuneracion(e.target.value)}
            ayuda={
              base.remuneracion.partes.length
                ? `Según el contrato: ${base.remuneracion.partes.map((p) => `${p.concepto.toLowerCase()} ${formatearPesos(p.monto)}`).join(', ')}. Agrega los bonos fijos si los había.`
                : 'No encontré el contrato: escribe la remuneración del último mes.'
            }
          />
          <Campo
            etiqueta="Días hábiles de feriado pendientes"
            inputMode="decimal"
            value={diasFeriado}
            onChange={(e) => setDiasFeriado(e.target.value)}
            ayuda="Saldo de vacaciones a la fecha de término. Se pagan en días corridos."
          />
        </div>
        <div className="grid gap-4 sm:grid-cols-2">
          {listaConceptos('Otros haberes (remuneración pendiente, bonos)', haberes, setHaberes)}
          {listaConceptos('Descuentos (anticipos, préstamos)', descuentos, setDescuentos)}
        </div>
        <p className="text-xs text-slate-500">
          UF {base.uf.toLocaleString('es-CL')} ({base.origenUf}). La remuneración del último mes trabajado va en su liquidación de sueldo, no aquí.
        </p>
        {error && <Aviso>{error}</Aviso>}
        <button className="boton-secundario">Calcular</button>
      </form>

      {calculo && (
        <div className="tarjeta space-y-3">
          <h2 className="font-medium text-slate-900">Resultado</h2>
          <p className="text-sm text-slate-600">
            {calculo.aniosServicio} {calculo.aniosServicio === 1 ? 'año completo' : 'años completos'} de servicio
            {calculo.aniosIndemnizados > 0 && `, se indemnizan ${calculo.aniosIndemnizados}`}.
          </p>
          <table className="w-full text-sm">
            <tbody>
              {calculo.haberes.map((h) => (
                <tr key={h.concepto} className="border-b border-slate-100">
                  <td className="py-1">{h.concepto}</td>
                  <td className="py-1 text-right">{formatearPesos(h.monto)}</td>
                </tr>
              ))}
              {calculo.descuentos.map((d) => (
                <tr key={d.concepto} className="border-b border-slate-100">
                  <td className="py-1">Menos: {d.concepto}</td>
                  <td className="py-1 text-right">-{formatearPesos(d.monto)}</td>
                </tr>
              ))}
              <tr className="font-semibold">
                <td className="py-2">Total a pagar</td>
                <td className="py-2 text-right">{formatearPesos(calculo.total)}</td>
              </tr>
            </tbody>
          </table>
          {calculo.avisos.map((a) => (
            <Aviso key={a} tipo="info">
              {a}
            </Aviso>
          ))}
          <div className="flex flex-wrap items-center gap-3">
            <button className="boton" disabled={ocupado} onClick={() => void generar()}>
              {ocupado ? 'Generando…' : 'Generar finiquito en PDF'}
            </button>
            {documentoId && (
              <a className="boton-secundario" href={`/api/rrhh/trabajadores/${base.trabajador.id}/documentos/${documentoId}`}>
                Descargar el último finiquito
              </a>
            )}
          </div>
          <p className="text-xs text-slate-500">
            El PDF queda en los documentos del trabajador, oculto en su portal. Es un modelo: revísalo, fírmenlo ante un ministro de fe o
            en el portal de la Dirección del Trabajo, y sube la versión firmada a su ficha.
          </p>
        </div>
      )}
    </div>
  );
}
