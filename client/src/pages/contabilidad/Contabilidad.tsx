import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { api, mensajeDeError } from '../../api.ts';
import { ImportarExcel, type Resultado } from '../../components/ImportarExcel.tsx';
import { Aviso, Cargando, Insignia, Titulo } from '../../components/ui.tsx';
import { formatearDia, formatearPesos, hoyIso } from '../../../../shared/formato.ts';
import {
  CUENTAS_INTEGRACION,
  DATOS_CUENTA_INTEGRACION,
  NOMBRE_CENTRALIZACION,
  NOMBRE_ORIGEN_ASIENTO,
  ORIGENES_ASIENTO,
  TIPOS_CENTRALIZACION,
  nivelDeCodigo,
  nombrePeriodo,
  type ColumnasBalance,
  type ConfiguracionContable,
  type OrigenAsiento,
} from '../../../../shared/contabilidad.ts';
import {
  anioCompleto,
  useCuentas,
  type AsientoResumen,
  type BalanceRespuesta,
  type EstadoCentralizacion,
  type Mayor,
} from './tipos.ts';

const PESTANAS = [
  ['diario', 'Libro diario'],
  ['mayor', 'Libro mayor'],
  ['balance', 'Balance'],
  ['centralizacion', 'Centralización'],
  ['configuracion', 'Cuentas de integración'],
] as const;
type Pestana = (typeof PESTANAS)[number][0];

export function Contabilidad() {
  const [parametros, setParametros] = useSearchParams();
  const ver = parametros.get('ver');
  const pestana: Pestana = PESTANAS.some(([clave]) => clave === ver) ? (ver as Pestana) : 'diario';

  return (
    <div className="max-w-6xl space-y-6">
      <div className="flex flex-wrap items-start gap-3">
        <Titulo descripcion="Asientos, libro mayor, balance de 8 columnas y la centralización mensual de ventas y compras.">
          Contabilidad
        </Titulo>
        <Link className="boton ml-auto" to="/contabilidad/asientos/nuevo">
          Nuevo asiento
        </Link>
      </div>
      <div className="flex gap-1 overflow-x-auto border-b border-slate-200">
        {PESTANAS.map(([clave, nombre]) => (
          <button
            key={clave}
            className={`-mb-px border-b-2 px-4 py-2 text-sm whitespace-nowrap ${pestana === clave ? 'border-sky-700 font-medium text-sky-800' : 'border-transparent text-slate-600 hover:text-slate-900'}`}
            onClick={() => setParametros(clave === 'diario' ? {} : { ver: clave })}
          >
            {nombre}
          </button>
        ))}
      </div>
      {pestana === 'diario' && <LibroDiario />}
      {pestana === 'mayor' && <LibroMayor cuentaInicial={Number(parametros.get('cuenta')) || null} />}
      {pestana === 'balance' && <Balance />}
      {pestana === 'centralizacion' && <Centralizacion />}
      {pestana === 'configuracion' && <Configuracion />}
    </div>
  );
}

function FiltroFechas({
  desde,
  hasta,
  cambiar,
}: {
  desde: string;
  hasta: string;
  cambiar: (desde: string, hasta: string) => void;
}) {
  return (
    <>
      <label className="block space-y-1">
        <span className="text-sm text-slate-600">Desde</span>
        <input className="campo w-40" type="date" value={desde} onChange={(e) => cambiar(e.target.value, hasta)} />
      </label>
      <label className="block space-y-1">
        <span className="text-sm text-slate-600">Hasta</span>
        <input className="campo w-40" type="date" value={hasta} onChange={(e) => cambiar(desde, e.target.value)} />
      </label>
    </>
  );
}

// ─── Libro diario ────────────────────────────────────────────────────────────

function LibroDiario() {
  const [rango, setRango] = useState(anioCompleto(hoyIso()));
  const [origen, setOrigen] = useState<OrigenAsiento | ''>('');
  const [buscar, setBuscar] = useState('');
  const [anulados, setAnulados] = useState(false);
  const [lista, setLista] = useState<AsientoResumen[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [verImportar, setVerImportar] = useState(false);

  const consulta = new URLSearchParams({ desde: rango.desde, hasta: rango.hasta });
  if (origen) consulta.set('origen', origen);
  if (buscar.trim()) consulta.set('buscar', buscar.trim());
  const q = consulta.toString();

  const cargar = useCallback(() => {
    setError(null);
    api
      .get<AsientoResumen[]>(`/contabilidad/asientos?${q}${anulados ? '&anulados=1' : ''}`)
      .then(setLista)
      .catch((err) => setError(mensajeDeError(err)));
  }, [q, anulados]);
  useEffect(() => {
    const t = setTimeout(cargar, 250);
    return () => clearTimeout(t);
  }, [cargar]);

  const total = (lista ?? []).filter((a) => a.estado === 'vigente').reduce((s, a) => s + a.total, 0);

  return (
    <div className="space-y-4">
      {error && <Aviso>{error}</Aviso>}
      <div className="flex flex-wrap items-end gap-2">
        <FiltroFechas desde={rango.desde} hasta={rango.hasta} cambiar={(desde, hasta) => setRango({ desde, hasta })} />
        <label className="block space-y-1">
          <span className="text-sm text-slate-600">Origen</span>
          <select className="campo w-44" value={origen} onChange={(e) => setOrigen(e.target.value as OrigenAsiento | '')}>
            <option value="">Todos</option>
            {ORIGENES_ASIENTO.map((o) => (
              <option key={o} value={o}>
                {NOMBRE_ORIGEN_ASIENTO[o]}
              </option>
            ))}
          </select>
        </label>
        <input className="campo w-56" placeholder="Glosa o número" value={buscar} onChange={(e) => setBuscar(e.target.value)} />
        <label className="flex items-center gap-2 pb-2 text-sm text-slate-700">
          <input type="checkbox" className="h-4 w-4" checked={anulados} onChange={(e) => setAnulados(e.target.checked)} />
          Ver anulados
        </label>
        <div className="ml-auto flex gap-2">
          <button className="boton-secundario" onClick={() => setVerImportar((v) => !v)}>
            Importar desde Excel
          </button>
          <a className="boton-secundario" href={`/api/contabilidad/asientos/exportar?${q}`} download>
            Exportar libro diario
          </a>
        </div>
      </div>

      {verImportar && (
        <ImportarExcel
          ruta="/contabilidad/asientos/importar"
          plantilla="/contabilidad/asientos/plantilla"
          descripcion="Una fila por línea. Las filas con el mismo número de asiento forman un asiento; la fecha y la glosa van en su primera fila. Cada asiento recibe el número correlativo que le toca."
          alTerminar={cargar}
          textos={{
            resumen: (r) => {
              const extra = r as Resultado & { asientos: number; total: number };
              return `${r.filas} filas leídas: ${extra.asientos} asientos que suman ${formatearPesos(extra.total)}.`;
            },
            listo: (r) => {
              const extra = r as Resultado & { numeros: { desde: number; hasta: number } | null };
              return extra.numeros
                ? `Listo: se guardaron ${r.nuevas} asientos (N° ${extra.numeros.desde} al ${extra.numeros.hasta}).`
                : `Listo: se guardaron ${r.nuevas} asientos.`;
            },
          }}
        />
      )}

      {!lista ? (
        <Cargando />
      ) : lista.length === 0 ? (
        <p className="text-sm text-slate-500">No hay asientos en estas fechas.</p>
      ) : (
        <div className="tarjeta overflow-x-auto p-0">
          <table className="w-full text-left text-sm">
            <thead className="border-b border-slate-200 bg-slate-50 text-slate-600">
              <tr>
                <th className="px-4 py-2 font-medium">N°</th>
                <th className="px-4 py-2 font-medium">Fecha</th>
                <th className="px-4 py-2 font-medium">Glosa</th>
                <th className="px-4 py-2 font-medium">Origen</th>
                <th className="px-4 py-2 text-right font-medium">Monto</th>
              </tr>
            </thead>
            <tbody>
              {lista.map((a) => (
                <tr key={a.id} className={`border-b border-slate-100 last:border-0 ${a.estado === 'anulado' ? 'text-slate-400' : ''}`}>
                  <td className="px-4 py-2 whitespace-nowrap">
                    <Link className="text-sky-700 hover:underline" to={`/contabilidad/asientos/${a.id}`}>
                      {a.numero}
                      {a.anio !== Number(rango.desde.slice(0, 4)) && <span className="text-slate-500">/{a.anio}</span>}
                    </Link>
                  </td>
                  <td className="px-4 py-2 whitespace-nowrap">{formatearDia(a.fecha)}</td>
                  <td className="px-4 py-2">
                    {a.glosa} {a.estado === 'anulado' && <Insignia>Anulado</Insignia>}
                  </td>
                  <td className="px-4 py-2">{NOMBRE_ORIGEN_ASIENTO[a.origen]}</td>
                  <td className="px-4 py-2 text-right whitespace-nowrap">{formatearPesos(a.total)}</td>
                </tr>
              ))}
            </tbody>
            <tfoot className="border-t border-slate-200 bg-slate-50 font-medium">
              <tr>
                <td className="px-4 py-2" colSpan={4}>
                  {lista.filter((a) => a.estado === 'vigente').length} asientos vigentes
                </td>
                <td className="px-4 py-2 text-right">{formatearPesos(total)}</td>
              </tr>
            </tfoot>
          </table>
        </div>
      )}
    </div>
  );
}

// ─── Libro mayor ─────────────────────────────────────────────────────────────

function LibroMayor({ cuentaInicial }: { cuentaInicial: number | null }) {
  const { cuentas, error: errorCuentas } = useCuentas();
  const [cuentaId, setCuentaId] = useState<number | null>(cuentaInicial);
  const [rango, setRango] = useState(anioCompleto(hoyIso()));
  const [mayor, setMayor] = useState<Mayor | null>(null);
  const [error, setError] = useState<string | null>(null);
  const imputables = useMemo(() => (cuentas ?? []).filter((c) => c.imputable), [cuentas]);
  const q = cuentaId ? new URLSearchParams({ cuentaId: String(cuentaId), desde: rango.desde, hasta: rango.hasta }).toString() : '';

  useEffect(() => {
    if (!q) return;
    setError(null);
    setMayor(null);
    api
      .get<Mayor>(`/contabilidad/mayor?${q}`)
      .then(setMayor)
      .catch((err) => setError(mensajeDeError(err)));
  }, [q]);

  return (
    <div className="space-y-4">
      {(error || errorCuentas) && <Aviso>{error ?? errorCuentas}</Aviso>}
      <div className="flex flex-wrap items-end gap-2">
        <label className="block space-y-1">
          <span className="text-sm text-slate-600">Cuenta</span>
          <select className="campo w-80" value={cuentaId ?? ''} onChange={(e) => setCuentaId(Number(e.target.value) || null)}>
            <option value="">Elige una cuenta</option>
            {imputables.map((c) => (
              <option key={c.id} value={c.id}>
                {c.codigo} {c.nombre}
                {c.activa ? '' : ' (desactivada)'}
              </option>
            ))}
          </select>
        </label>
        <FiltroFechas desde={rango.desde} hasta={rango.hasta} cambiar={(desde, hasta) => setRango({ desde, hasta })} />
        {mayor && (
          <a className="boton-secundario ml-auto" href={`/api/contabilidad/mayor/exportar?${q}`} download>
            Exportar a Excel
          </a>
        )}
      </div>
      {!cuentaId ? (
        <p className="text-sm text-slate-500">Elige una cuenta para ver sus movimientos y su saldo.</p>
      ) : !mayor ? (
        !error && <Cargando />
      ) : (
        <div className="tarjeta overflow-x-auto p-0">
          <table className="w-full text-left text-sm">
            <thead className="border-b border-slate-200 bg-slate-50 text-slate-600">
              <tr>
                <th className="px-4 py-2 font-medium">Fecha</th>
                <th className="px-4 py-2 font-medium">N°</th>
                <th className="px-4 py-2 font-medium">Glosa</th>
                <th className="px-4 py-2 text-right font-medium">Debe</th>
                <th className="px-4 py-2 text-right font-medium">Haber</th>
                <th className="px-4 py-2 text-right font-medium">Saldo</th>
              </tr>
            </thead>
            <tbody>
              <tr className="border-b border-slate-100 text-slate-600">
                <td className="px-4 py-2 whitespace-nowrap">{formatearDia(mayor.desde)}</td>
                <td />
                <td className="px-4 py-2" colSpan={3}>
                  Saldo anterior
                </td>
                <td className="px-4 py-2 text-right whitespace-nowrap">{formatearPesos(mayor.saldoAnterior)}</td>
              </tr>
              {mayor.movimientos.map((m, i) => (
                <tr key={i} className="border-b border-slate-100 last:border-0">
                  <td className="px-4 py-2 whitespace-nowrap">{formatearDia(m.fecha)}</td>
                  <td className="px-4 py-2">
                    <Link className="text-sky-700 hover:underline" to={`/contabilidad/asientos/${m.asientoId}`}>
                      {m.numero}
                    </Link>
                  </td>
                  <td className="px-4 py-2">
                    {m.glosa}
                    {m.detalle && <span className="block text-xs text-slate-500">{m.detalle}</span>}
                  </td>
                  <td className="px-4 py-2 text-right whitespace-nowrap">{m.debe ? formatearPesos(m.debe) : ''}</td>
                  <td className="px-4 py-2 text-right whitespace-nowrap">{m.haber ? formatearPesos(m.haber) : ''}</td>
                  <td className="px-4 py-2 text-right whitespace-nowrap">{formatearPesos(m.saldo)}</td>
                </tr>
              ))}
            </tbody>
            <tfoot className="border-t border-slate-200 bg-slate-50 font-medium">
              <tr>
                <td className="px-4 py-2" colSpan={3}>
                  Totales del período
                </td>
                <td className="px-4 py-2 text-right whitespace-nowrap">{formatearPesos(mayor.debe)}</td>
                <td className="px-4 py-2 text-right whitespace-nowrap">{formatearPesos(mayor.haber)}</td>
                <td className="px-4 py-2 text-right whitespace-nowrap">{formatearPesos(mayor.saldoFinal)}</td>
              </tr>
            </tfoot>
          </table>
          <p className="px-4 py-2 text-xs text-slate-500">
            Saldo positivo es deudor y negativo es acreedor.
            {mayor.cuenta.tipo === 'perdida' || mayor.cuenta.tipo === 'ganancia' ? ' Las cuentas de resultado parten de cero cada 1 de enero.' : ''}
          </p>
        </div>
      )}
    </div>
  );
}

// ─── Balance ─────────────────────────────────────────────────────────────────

const COLUMNAS_BALANCE: [keyof ColumnasBalance, string][] = [
  ['debitos', 'Débitos'],
  ['creditos', 'Créditos'],
  ['deudor', 'Deudor'],
  ['acreedor', 'Acreedor'],
  ['activo', 'Activo'],
  ['pasivo', 'Pasivo'],
  ['perdida', 'Pérdida'],
  ['ganancia', 'Ganancia'],
];

function Balance() {
  const [rango, setRango] = useState(anioCompleto(hoyIso()));
  const [balance, setBalance] = useState<BalanceRespuesta | null>(null);
  const [error, setError] = useState<string | null>(null);
  const q = new URLSearchParams(rango).toString();

  useEffect(() => {
    setError(null);
    api
      .get<BalanceRespuesta>(`/contabilidad/balance?${q}`)
      .then(setBalance)
      .catch((err) => setError(mensajeDeError(err)));
  }, [q]);

  const celda = (v: number) => (v ? formatearPesos(v) : '');
  const r = balance?.resultado ?? 0;
  const filaResultado: Partial<ColumnasBalance> = { activo: r < 0 ? -r : 0, pasivo: r > 0 ? r : 0, perdida: r > 0 ? r : 0, ganancia: r < 0 ? -r : 0 };

  return (
    <div className="space-y-4">
      {error && <Aviso>{error}</Aviso>}
      <div className="flex flex-wrap items-end gap-2">
        <FiltroFechas desde={rango.desde} hasta={rango.hasta} cambiar={(desde, hasta) => setRango({ desde, hasta })} />
        {balance && balance.filas.length > 0 && (
          <a className="boton-secundario ml-auto" href={`/api/contabilidad/balance/exportar?${q}`} download>
            Exportar a Excel
          </a>
        )}
      </div>
      {!balance ? (
        !error && <Cargando />
      ) : balance.filas.length === 0 ? (
        <p className="text-sm text-slate-500">No hay asientos en estas fechas.</p>
      ) : (
        <>
          <p className="text-sm text-slate-700">
            {r >= 0 ? 'Utilidad' : 'Pérdida'} del período: <strong>{formatearPesos(Math.abs(r))}</strong>
          </p>
          <div className="tarjeta overflow-x-auto p-0">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-slate-200 bg-slate-50 text-slate-600">
                <tr>
                  <th className="px-3 py-2 font-medium">Cuenta</th>
                  {COLUMNAS_BALANCE.map(([clave, titulo]) => (
                    <th key={clave} className="px-3 py-2 text-right font-medium">
                      {titulo}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {balance.filas.map((f) => (
                  <tr key={f.codigo} className="border-b border-slate-100">
                    <td className="px-3 py-1.5 whitespace-nowrap">
                      <span className="text-slate-500">{f.codigo}</span> {f.nombre}
                    </td>
                    {COLUMNAS_BALANCE.map(([clave]) => (
                      <td key={clave} className="px-3 py-1.5 text-right whitespace-nowrap">
                        {celda(f[clave])}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
              <tfoot className="border-t border-slate-200 bg-slate-50">
                <tr>
                  <td className="px-3 py-1.5 font-medium">Subtotales</td>
                  {COLUMNAS_BALANCE.map(([clave]) => (
                    <td key={clave} className="px-3 py-1.5 text-right whitespace-nowrap">
                      {celda(balance.subtotales[clave])}
                    </td>
                  ))}
                </tr>
                <tr>
                  <td className="px-3 py-1.5">{r >= 0 ? 'Utilidad del ejercicio' : 'Pérdida del ejercicio'}</td>
                  {COLUMNAS_BALANCE.map(([clave]) => (
                    <td key={clave} className="px-3 py-1.5 text-right whitespace-nowrap">
                      {celda(filaResultado[clave] ?? 0)}
                    </td>
                  ))}
                </tr>
                <tr className="font-medium">
                  <td className="px-3 py-1.5">Totales</td>
                  {COLUMNAS_BALANCE.map(([clave]) => (
                    <td key={clave} className="px-3 py-1.5 text-right whitespace-nowrap">
                      {celda(balance.totales[clave])}
                    </td>
                  ))}
                </tr>
              </tfoot>
            </table>
          </div>
        </>
      )}
    </div>
  );
}

// ─── Centralización ──────────────────────────────────────────────────────────

interface ResultadoCentralizar {
  periodo: string;
  resultados: { tipo: keyof typeof NOMBRE_CENTRALIZACION; accion: string; numero: number | null; total: number }[];
}

const TEXTO_ACCION: Record<string, string> = {
  creado: 'asiento creado',
  actualizado: 'asiento actualizado',
  sin_cambios: 'sin cambios',
  sin_movimientos: 'sin movimientos',
  anulado: 'asiento anulado, ya no hay movimientos',
};

function Centralizacion() {
  const anioActual = Number(hoyIso().slice(0, 4));
  const [anio, setAnio] = useState(anioActual);
  const [estado, setEstado] = useState<EstadoCentralizacion | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [ocupado, setOcupado] = useState<string | null>(null);
  const [resultado, setResultado] = useState<ResultadoCentralizar | null>(null);

  const cargar = useCallback(() => {
    setError(null);
    api
      .get<EstadoCentralizacion>(`/contabilidad/centralizacion?anio=${anio}`)
      .then(setEstado)
      .catch((err) => setError(mensajeDeError(err)));
  }, [anio]);
  useEffect(cargar, [cargar]);

  async function centralizar(periodo: string) {
    setOcupado(periodo);
    setError(null);
    setResultado(null);
    try {
      setResultado(await api.post<ResultadoCentralizar>('/contabilidad/centralizar', { periodo }));
      cargar();
    } catch (err) {
      setError(mensajeDeError(err));
    } finally {
      setOcupado(null);
    }
  }

  return (
    <div className="space-y-4">
      <p className="text-sm text-slate-600">
        Cada mes se resume en un asiento por tipo: ventas (facturas, boletas y notas de crédito), compras, pagos a proveedores y
        costo de lo vendido. Si después registras o corriges documentos de ese mes, vuelve a centralizarlo: el asiento se
        reemplaza y conserva su número. Los ajustes de inventario se contabilizan con un asiento manual.
      </p>
      {error && <Aviso>{error}</Aviso>}
      {resultado && (
        <Aviso tipo="exito">
          {nombrePeriodo(resultado.periodo)}:{' '}
          {resultado.resultados
            .map((r) => `${NOMBRE_CENTRALIZACION[r.tipo]} ${TEXTO_ACCION[r.accion] ?? r.accion}${r.numero ? ` (N° ${r.numero})` : ''}`)
            .join('; ')}
          .
        </Aviso>
      )}
      {estado && !estado.completa && (
        <Aviso tipo="info">
          Faltan cuentas de integración. Revísalas en la pestaña{' '}
          <Link className="underline" to="/contabilidad?ver=configuracion">
            Cuentas de integración
          </Link>{' '}
          antes de centralizar.
        </Aviso>
      )}
      <label className="block w-32 space-y-1">
        <span className="text-sm text-slate-600">Año</span>
        <select className="campo" value={anio} onChange={(e) => setAnio(Number(e.target.value))}>
          {[anioActual + 1, anioActual, anioActual - 1, anioActual - 2].map((a) => (
            <option key={a} value={a}>
              {a}
            </option>
          ))}
        </select>
      </label>
      {!estado ? (
        !error && <Cargando />
      ) : estado.meses.length === 0 ? (
        <p className="text-sm text-slate-500">Ese año aún no empieza.</p>
      ) : (
        <div className="tarjeta overflow-x-auto p-0">
          <table className="w-full text-left text-sm">
            <thead className="border-b border-slate-200 bg-slate-50 text-slate-600">
              <tr>
                <th className="px-4 py-2 font-medium">Mes</th>
                {TIPOS_CENTRALIZACION.map((t) => (
                  <th key={t} className="px-4 py-2 font-medium">
                    {NOMBRE_CENTRALIZACION[t]}
                  </th>
                ))}
                <th className="px-4 py-2" />
              </tr>
            </thead>
            <tbody>
              {estado.meses.map((m) => {
                const pendiente = TIPOS_CENTRALIZACION.some((t) => m.tipos[t].desactualizado);
                return (
                  <tr key={m.periodo} className="border-b border-slate-100 last:border-0">
                    <td className="px-4 py-2 whitespace-nowrap capitalize">{nombrePeriodo(m.periodo)}</td>
                    {TIPOS_CENTRALIZACION.map((t) => {
                      const c = m.tipos[t];
                      return (
                        <td key={t} className="px-4 py-2 whitespace-nowrap">
                          {c.asientoId ? (
                            <Link className="text-sky-700 hover:underline" to={`/contabilidad/asientos/${c.asientoId}`}>
                              N° {c.numero} · {formatearPesos(c.total)}
                            </Link>
                          ) : c.totalActual ? (
                            <span className="text-slate-600">{formatearPesos(c.totalActual)} por centralizar</span>
                          ) : (
                            <span className="text-slate-400">—</span>
                          )}
                          {c.asientoId && c.desactualizado && (
                            <span className="ml-1">
                              <Insignia tono="azul">Hay cambios</Insignia>
                            </span>
                          )}
                        </td>
                      );
                    })}
                    <td className="px-4 py-2 text-right">
                      <button
                        className={pendiente ? 'boton' : 'boton-secundario'}
                        disabled={ocupado !== null || !estado.completa}
                        onClick={() => void centralizar(m.periodo)}
                      >
                        {ocupado === m.periodo ? 'Centralizando…' : 'Centralizar'}
                      </button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

// ─── Cuentas de integración ──────────────────────────────────────────────────

function Configuracion() {
  const { cuentas, error: errorCuentas } = useCuentas();
  const [config, setConfig] = useState<{ guardada: boolean; cuentas: ConfiguracionContable } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [listo, setListo] = useState(false);
  const [guardando, setGuardando] = useState(false);

  useEffect(() => {
    api
      .get<{ guardada: boolean; cuentas: ConfiguracionContable }>('/contabilidad/configuracion')
      .then(setConfig)
      .catch((err) => setError(mensajeDeError(err)));
  }, []);

  async function guardar() {
    if (!config) return;
    setGuardando(true);
    setError(null);
    setListo(false);
    try {
      setConfig(await api.put('/contabilidad/configuracion', config.cuentas));
      setListo(true);
    } catch (err) {
      setError(mensajeDeError(err));
    } finally {
      setGuardando(false);
    }
  }

  if (!config || !cuentas) return (error ?? errorCuentas) ? <Aviso>{error ?? errorCuentas}</Aviso> : <Cargando />;
  const opciones = cuentas.filter((c) => c.imputable && (c.activa || CUENTAS_INTEGRACION.some((k) => config.cuentas[k] === c.id)));

  return (
    <div className="max-w-3xl space-y-4">
      <p className="text-sm text-slate-600">
        Las cuentas que usa la centralización.{' '}
        {config.guardada
          ? 'Puedes cambiarlas cuando quieras; afectan a lo que centralices desde ahora.'
          : 'Te sugiero las del plan base según su código. Revísalas y guárdalas.'}
      </p>
      {error && <Aviso>{error}</Aviso>}
      {listo && <Aviso tipo="exito">Cuentas guardadas.</Aviso>}
      <div className="tarjeta space-y-3">
        {CUENTAS_INTEGRACION.map((clave) => (
          <label key={clave} className="grid gap-1 sm:grid-cols-[14rem_1fr] sm:items-center">
            <span>
              <span className="block text-sm font-medium text-slate-700">{DATOS_CUENTA_INTEGRACION[clave].nombre}</span>
              <span className="block text-xs text-slate-500">{DATOS_CUENTA_INTEGRACION[clave].ayuda}</span>
            </span>
            <select
              className="campo"
              value={config.cuentas[clave] ?? ''}
              onChange={(e) => {
                setListo(false);
                setConfig({ ...config, cuentas: { ...config.cuentas, [clave]: Number(e.target.value) || null } });
              }}
            >
              <option value="">Sin elegir</option>
              {opciones.map((c) => (
                <option key={c.id} value={c.id}>
                  {' '.repeat((nivelDeCodigo(c.codigo) - 1) * 2)}
                  {c.codigo} {c.nombre}
                </option>
              ))}
            </select>
          </label>
        ))}
        <div className="pt-2">
          <button className="boton" disabled={guardando} onClick={() => void guardar()}>
            {guardando ? 'Guardando…' : 'Guardar cuentas'}
          </button>
        </div>
      </div>
    </div>
  );
}
