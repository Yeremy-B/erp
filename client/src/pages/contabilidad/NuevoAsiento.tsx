import { useEffect, useMemo, useState, type FormEvent } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { api, mensajeDeError } from '../../api.ts';
import { Aviso, Cargando, Titulo } from '../../components/ui.tsx';
import { formatearPesos, hoyIso } from '../../../../shared/formato.ts';
import { LINEAS_MAXIMAS_ASIENTO, problemaDelAsiento, totalesAsiento } from '../../../../shared/contabilidad.ts';
import { useCuentas, type AsientoCompleto } from './tipos.ts';

interface LineaEditable {
  clave: number;
  cuentaId: number | null;
  debe: string;
  haber: string;
  detalle: string;
}

let siguienteClave = 1;
function lineaVacia(): LineaEditable {
  return { clave: siguienteClave++, cuentaId: null, debe: '', haber: '', detalle: '' };
}

/** "1.234.567" o "1234567" → 1234567. Vacío es 0; cualquier otra cosa es NaN. */
function leerMonto(texto: string): number {
  const limpio = texto.replace(/[.\s$]/g, '');
  if (limpio === '') return 0;
  return /^\d+$/.test(limpio) ? Number(limpio) : Number.NaN;
}

/** Crea un asiento manual o, con ?editar=id, corrige uno existente. */
export function NuevoAsiento() {
  const [parametros] = useSearchParams();
  const editarId = Number(parametros.get('editar')) || null;
  const navegar = useNavigate();
  const { cuentas, error: errorCuentas } = useCuentas();
  const [fecha, setFecha] = useState(hoyIso());
  const [glosa, setGlosa] = useState('');
  const [lineas, setLineas] = useState<LineaEditable[]>(() => [lineaVacia(), lineaVacia()]);
  const [original, setOriginal] = useState<AsientoCompleto | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [enviando, setEnviando] = useState(false);

  useEffect(() => {
    if (!editarId) return;
    api
      .get<AsientoCompleto>(`/contabilidad/asientos/${editarId}`)
      .then((a) => {
        setOriginal(a);
        setFecha(a.fecha);
        setGlosa(a.glosa);
        setLineas(
          a.lineas.map((l) => ({
            clave: siguienteClave++,
            cuentaId: l.cuentaId,
            debe: l.debe ? String(l.debe) : '',
            haber: l.haber ? String(l.haber) : '',
            detalle: l.detalle ?? '',
          })),
        );
      })
      .catch((err) => setError(mensajeDeError(err)));
  }, [editarId]);

  // Cuentas que se pueden usar: imputables y activas, más las que ya tenía el asiento que se corrige.
  const opciones = useMemo(() => {
    const yaUsadas = new Set(original?.lineas.map((l) => l.cuentaId) ?? []);
    return (cuentas ?? []).filter((c) => c.imputable && (c.activa || yaUsadas.has(c.id)));
  }, [cuentas, original]);

  const montos = lineas.map((l) => ({ debe: leerMonto(l.debe), haber: leerMonto(l.haber) }));
  const montosValidos = montos.every((m) => Number.isFinite(m.debe) && Number.isFinite(m.haber));
  const totales = montosValidos ? totalesAsiento(montos) : null;

  function cambiar(clave: number, cambio: Partial<LineaEditable>) {
    setLineas((actuales) => actuales.map((l) => (l.clave === clave ? { ...l, ...cambio } : l)));
  }

  function cuadrarEn(clave: number) {
    if (!totales || totales.diferencia === 0) return;
    const linea = lineas.find((l) => l.clave === clave);
    if (!linea) return;
    const m = { debe: leerMonto(linea.debe), haber: leerMonto(linea.haber) };
    // diferencia = debe − haber: si sobra debe, la línea pone haber; si falta, pone debe.
    const neto = m.debe - m.haber - totales.diferencia;
    cambiar(clave, neto >= 0 ? { debe: neto ? String(neto) : '', haber: '' } : { debe: '', haber: String(-neto) });
  }

  async function guardar(e: FormEvent) {
    e.preventDefault();
    setError(null);
    const usadas = lineas.filter((l) => l.cuentaId || l.debe.trim() || l.haber.trim() || l.detalle.trim());
    const sinCuenta = usadas.findIndex((l) => !l.cuentaId);
    if (sinCuenta >= 0) return setError(`Línea ${lineas.indexOf(usadas[sinCuenta]!) + 1}: elige una cuenta.`);
    const cuerpo = {
      fecha,
      glosa: glosa.trim(),
      lineas: usadas.map((l) => ({
        cuentaId: l.cuentaId,
        debe: leerMonto(l.debe),
        haber: leerMonto(l.haber),
        detalle: l.detalle.trim() || null,
      })),
    };
    if (cuerpo.lineas.some((l) => !Number.isFinite(l.debe) || !Number.isFinite(l.haber))) {
      return setError('Los montos son pesos enteros, sin decimales.');
    }
    const problema = problemaDelAsiento(cuerpo.lineas);
    if (problema) return setError(problema);
    setEnviando(true);
    try {
      const guardado = editarId
        ? await api.put<AsientoCompleto>(`/contabilidad/asientos/${editarId}`, cuerpo)
        : await api.post<AsientoCompleto>('/contabilidad/asientos', cuerpo);
      navegar(`/contabilidad/asientos/${guardado.id}`);
    } catch (err) {
      setError(mensajeDeError(err));
      setEnviando(false);
    }
  }

  if (errorCuentas) return <Aviso>{errorCuentas}</Aviso>;
  if (!cuentas || (editarId && !original && !error)) return <Cargando />;
  if (original?.origen === 'centralizacion') {
    return (
      <Aviso tipo="info">
        Este asiento viene de la centralización. Corrige el documento de origen y vuelve a centralizar el mes.{' '}
        <Link className="underline" to="/contabilidad?ver=centralizacion">
          Ir a centralización
        </Link>
      </Aviso>
    );
  }

  return (
    <form onSubmit={guardar} className="max-w-6xl space-y-6">
      <Titulo
        descripcion={
          editarId
            ? 'El asiento conserva su número. La corrección queda registrada en la auditoría.'
            : 'El número se asigna al guardar, correlativo dentro del año de la fecha.'
        }
      >
        {editarId && original ? `Corregir asiento N° ${original.numero}` : 'Nuevo asiento'}
      </Titulo>
      {error && <Aviso>{error}</Aviso>}
      {opciones.length === 0 && (
        <Aviso tipo="info">
          No hay cuentas imputables activas. Revísalas en el{' '}
          <Link className="underline" to="/maestros/plan-de-cuentas">
            plan de cuentas
          </Link>
          .
        </Aviso>
      )}

      <div className="tarjeta grid gap-4 sm:grid-cols-[12rem_1fr]">
        <label className="block space-y-1">
          <span className="text-sm text-slate-600">Fecha</span>
          <input className="campo" type="date" required value={fecha} onChange={(e) => setFecha(e.target.value)} />
        </label>
        <label className="block space-y-1">
          <span className="text-sm text-slate-600">Glosa</span>
          <input
            className="campo"
            required
            maxLength={200}
            placeholder="Por ejemplo: Pago de arriendo de diciembre"
            value={glosa}
            onChange={(e) => setGlosa(e.target.value)}
          />
        </label>
      </div>

      <div className="tarjeta overflow-x-auto p-0">
        <table className="w-full text-left text-sm">
          <thead className="border-b border-slate-200 bg-slate-50 text-slate-600">
            <tr>
              <th className="px-3 py-2 font-medium">Cuenta</th>
              <th className="px-3 py-2 font-medium">Detalle</th>
              <th className="w-36 px-3 py-2 text-right font-medium">Debe</th>
              <th className="w-36 px-3 py-2 text-right font-medium">Haber</th>
              <th className="w-24 px-3 py-2" />
            </tr>
          </thead>
          <tbody>
            {lineas.map((l, i) => (
              <tr key={l.clave} className="border-b border-slate-100 align-top">
                <td className="px-3 py-2">
                  <select
                    aria-label={`Cuenta de la línea ${i + 1}`}
                    className="campo min-w-64"
                    value={l.cuentaId ?? ''}
                    onChange={(e) => cambiar(l.clave, { cuentaId: Number(e.target.value) || null })}
                  >
                    <option value="">Elige una cuenta</option>
                    {opciones.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.codigo} {c.nombre}
                        {c.activa ? '' : ' (desactivada)'}
                      </option>
                    ))}
                  </select>
                </td>
                <td className="px-3 py-2">
                  <input
                    aria-label={`Detalle de la línea ${i + 1}`}
                    className="campo"
                    maxLength={200}
                    value={l.detalle}
                    onChange={(e) => cambiar(l.clave, { detalle: e.target.value })}
                  />
                </td>
                <td className="px-3 py-2">
                  <input
                    aria-label={`Debe de la línea ${i + 1}`}
                    className="campo text-right"
                    inputMode="numeric"
                    value={l.debe}
                    onChange={(e) => cambiar(l.clave, { debe: e.target.value, ...(e.target.value.trim() ? { haber: '' } : {}) })}
                  />
                </td>
                <td className="px-3 py-2">
                  <input
                    aria-label={`Haber de la línea ${i + 1}`}
                    className="campo text-right"
                    inputMode="numeric"
                    value={l.haber}
                    onChange={(e) => cambiar(l.clave, { haber: e.target.value, ...(e.target.value.trim() ? { debe: '' } : {}) })}
                  />
                </td>
                <td className="px-3 py-2 text-right whitespace-nowrap">
                  {totales && totales.diferencia !== 0 && (
                    <button
                      type="button"
                      className="mr-2 text-xs text-sky-700 hover:underline"
                      title="Pone en esta línea el monto que falta para cuadrar"
                      onClick={() => cuadrarEn(l.clave)}
                    >
                      Cuadrar
                    </button>
                  )}
                  {lineas.length > 2 && (
                    <button
                      type="button"
                      className="text-xs text-red-700 hover:underline"
                      onClick={() => setLineas((actuales) => actuales.filter((x) => x.clave !== l.clave))}
                    >
                      Quitar
                    </button>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
          <tfoot className="border-t border-slate-200 bg-slate-50 font-medium">
            <tr>
              <td className="px-3 py-2" colSpan={2}>
                <button
                  type="button"
                  className="text-sm text-sky-700 hover:underline disabled:text-slate-400"
                  disabled={lineas.length >= LINEAS_MAXIMAS_ASIENTO}
                  onClick={() => setLineas((actuales) => [...actuales, lineaVacia()])}
                >
                  Agregar línea
                </button>
              </td>
              <td className="px-3 py-2 text-right whitespace-nowrap">{totales ? formatearPesos(totales.debe) : '—'}</td>
              <td className="px-3 py-2 text-right whitespace-nowrap">{totales ? formatearPesos(totales.haber) : '—'}</td>
              <td />
            </tr>
          </tfoot>
        </table>
      </div>

      <div className="flex flex-wrap items-center gap-3">
        <button className="boton" disabled={enviando}>
          {enviando ? 'Guardando…' : editarId ? 'Guardar corrección' : 'Guardar asiento'}
        </button>
        <Link className="boton-secundario" to={editarId ? `/contabilidad/asientos/${editarId}` : '/contabilidad'}>
          Cancelar
        </Link>
        <p className={`text-sm ${totales && totales.diferencia === 0 ? 'text-emerald-700' : 'text-amber-700'}`}>
          {!totales
            ? 'Hay un monto que no es un número entero.'
            : totales.diferencia === 0
              ? totales.debe > 0
                ? 'El asiento cuadra.'
                : 'Ingresa los montos.'
              : `Falta cuadrar ${formatearPesos(Math.abs(totales.diferencia))} en el ${totales.diferencia > 0 ? 'haber' : 'debe'}.`}
        </p>
      </div>
    </form>
  );
}
