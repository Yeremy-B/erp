import { useCallback, useEffect, useState, type ChangeEvent, type FormEvent } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { api, descargar, ErrorApi, mensajeDeError } from '../../api.ts';
import { Aviso, Cargando, Insignia, Titulo } from '../../components/ui.tsx';
import { formatearPesos, hoyIso } from '../../../../shared/formato.ts';
import { formatearRut } from '../../../../shared/rut.ts';
import { AFPS, NOMBRE_AFP, NOMBRE_TIPO_CONTRATO, type TipoContrato } from '../../../../shared/rrhh.ts';
import {
  CAJAS_COMPENSACION,
  NOMBRE_ESTADO_LIQUIDACION,
  ORGANISMOS_LEY_16744,
  type Calculo,
  type EstadoLiquidacion,
  type Linea,
  type Parametros,
} from '../../../../shared/remuneraciones.ts';
import { nombrePeriodo } from '../../../../shared/contabilidad.ts';

interface Bono {
  nombre: string;
  monto: number;
  imponible: boolean;
}
interface Descuento {
  nombre: string;
  monto: number;
}
interface LiquidacionVista {
  id: number;
  estado: EstadoLiquidacion;
  diasTrabajados: number;
  horasExtra: number;
  bonos: Bono[];
  descuentos: Descuento[];
  calculo: Calculo;
  documentoId: number | null;
}
interface Fila {
  trabajador: { id: number; rut: string; nombre: string; cargo: string; estado: string };
  contrato: { id: number; tipo: TipoContrato; sueldoBase: number; cargo: string } | null;
  diasSugeridos: number;
  liquidacion: LiquidacionVista | null;
}
interface Mes {
  periodo: string;
  parametros: { guardados: boolean; origen: string };
  filas: Fila[];
  totales: {
    liquidaciones: number;
    emitidas: number;
    totalHaberes: number;
    cotizacionesTrabajador: number;
    impuesto: number;
    liquido: number;
    aportesEmpleador: number;
    costoEmpresa: number;
  };
}
interface RespuestaParametros {
  guardados: boolean;
  origen: string;
  valores: Parametros;
  referencia: string;
}

const PERIODO = /^\d{4}-(0[1-9]|1[0-2])$/;

/** Remuneraciones del mes: parámetros, liquidaciones de cada trabajador, emisión y libro. */
export function Remuneraciones() {
  const [params, setParams] = useSearchParams();
  const mesUrl = params.get('mes') ?? '';
  const periodo = PERIODO.test(mesUrl) ? mesUrl : hoyIso().slice(0, 7);
  const [mes, setMes] = useState<Mes | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [detalles, setDetalles] = useState<string[]>([]);
  const [aviso, setAviso] = useState<string | null>(null);
  const [verParametros, setVerParametros] = useState(false);
  const [abierta, setAbierta] = useState<number | null>(null);
  const [ocupado, setOcupado] = useState(false);

  const cargar = useCallback(() => {
    api
      .get<Mes>(`/remuneraciones/periodos/${periodo}`)
      .then((m) => {
        setMes(m);
        if (!m.parametros.guardados) setVerParametros(true);
      })
      .catch((err) => setError(mensajeDeError(err)));
  }, [periodo]);
  useEffect(() => {
    setMes(null);
    setAbierta(null);
    setVerParametros(false);
    cargar();
  }, [cargar]);

  async function accion(fn: () => Promise<string | void>) {
    setError(null);
    setDetalles([]);
    setAviso(null);
    setOcupado(true);
    try {
      const texto = await fn();
      if (texto) setAviso(texto);
      cargar();
    } catch (err) {
      setError(mensajeDeError(err));
      if (err instanceof ErrorApi) setDetalles(err.detalles);
    } finally {
      setOcupado(false);
    }
  }

  const declaracion = (archivo: 'previred' | 'lre') =>
    accion(async () => {
      await descargar(`/remuneraciones/periodos/${periodo}/${archivo}`);
      return archivo === 'previred'
        ? 'Archivo de Previred descargado. Súbelo en Previred y revisa lo que te marque su validador antes de pagar.'
        : 'Libro de Remuneraciones Electrónico descargado. Súbelo en el portal de la Dirección del Trabajo.';
    });

  const generar = () =>
    accion(async () => {
      const r = await api.post<{ creadas: number; sinContrato: string[] }>(`/remuneraciones/periodos/${periodo}/generar`);
      const faltan = r.sinContrato.length ? ` Sin contrato vigente: ${r.sinContrato.join(', ')}.` : '';
      return `${r.creadas === 1 ? 'Se creó 1 borrador' : `Se crearon ${r.creadas} borradores`}.${faltan}`;
    });
  const emitirTodas = () => {
    if (!window.confirm(`¿Emitir todos los borradores de ${nombrePeriodo(periodo)}? Cada trabajador verá su liquidación en su portal.`)) return;
    void accion(async () => {
      const r = await api.post<{ emitidas: number }>(`/remuneraciones/periodos/${periodo}/emitir`);
      return r.emitidas === 1 ? 'Se emitió 1 liquidación.' : `Se emitieron ${r.emitidas} liquidaciones.`;
    });
  };

  const borradores = mes?.filas.filter((f) => f.liquidacion?.estado === 'borrador').length ?? 0;
  const pendientes = mes?.filas.filter((f) => f.contrato && f.diasSugeridos > 0 && !f.liquidacion).length ?? 0;

  return (
    <div className="max-w-6xl space-y-6">
      <Titulo descripcion="Liquidaciones de sueldo del mes, con su PDF para el trabajador y el libro de remuneraciones.">Remuneraciones</Titulo>

      <div className="flex flex-wrap items-center gap-2">
        <label className="flex items-center gap-2 text-sm text-slate-700">
          Mes
          <input
            type="month"
            className="campo w-auto"
            value={periodo}
            onChange={(e) => e.target.value && setParams({ mes: e.target.value })}
          />
        </label>
        <button className="boton-secundario" onClick={() => setVerParametros((v) => !v)}>
          {verParametros ? 'Ocultar parámetros' : 'Parámetros del mes'}
        </button>
        <div className="ml-auto flex flex-wrap gap-2">
          {pendientes > 0 && (
            <button className="boton-secundario" disabled={ocupado || !mes?.parametros.guardados} onClick={() => void generar()}>
              Generar borradores ({pendientes})
            </button>
          )}
          {borradores > 0 && (
            <button className="boton" disabled={ocupado} onClick={emitirTodas}>
              Emitir todas ({borradores})
            </button>
          )}
          <a className="boton-secundario" href={`/api/remuneraciones/periodos/${periodo}/excel`} download>
            Libro a Excel
          </a>
          {(mes?.totales.emitidas ?? 0) > 0 && (
            <>
              <button className="boton-secundario" disabled={ocupado} onClick={() => void declaracion('previred')}>
                Archivo Previred
              </button>
              <button className="boton-secundario" disabled={ocupado} onClick={() => void declaracion('lre')}>
                Libro electrónico (DT)
              </button>
            </>
          )}
        </div>
      </div>

      {error && (
        <Aviso>
          {error}
          {detalles.length > 0 && (
            <ul className="mt-1 list-disc pl-5">
              {detalles.map((d) => (
                <li key={d}>{d}</li>
              ))}
            </ul>
          )}
        </Aviso>
      )}
      {aviso && <Aviso tipo="exito">{aviso}</Aviso>}

      {verParametros && <FormularioParametros periodo={periodo} alGuardar={(t) => {
            setAviso(t);
            cargar();
          }} />}

      {!mes ? (
        <Cargando />
      ) : (
        <>
          {!mes.parametros.guardados && !verParametros && (
            <Aviso tipo="info">Guarda los parámetros de {nombrePeriodo(periodo)} para calcular las liquidaciones.</Aviso>
          )}
          {mes.totales.liquidaciones > 0 && (
            <div className="grid gap-3 sm:grid-cols-4">
              <Cifra titulo="Total haberes" valor={mes.totales.totalHaberes} />
              <Cifra titulo="Líquido a pagar" valor={mes.totales.liquido} />
              <Cifra titulo="Cotizaciones e impuesto" valor={mes.totales.cotizacionesTrabajador + mes.totales.impuesto + mes.totales.aportesEmpleador} ayuda="Lo que se paga en Previred y al SII" />
              <Cifra titulo="Costo empresa" valor={mes.totales.costoEmpresa} />
            </div>
          )}
          {mes.filas.length === 0 ? (
            <p className="text-sm text-slate-500">
              No hay trabajadores con ingreso en {nombrePeriodo(periodo)}. Agrégalos en <Link to="/rrhh" className="text-sky-800 hover:underline">Recursos humanos</Link>.
            </p>
          ) : (
            <div className="tarjeta overflow-x-auto p-0">
              <table className="w-full text-left text-sm">
                <thead className="border-b border-slate-200 bg-slate-50 text-slate-600">
                  <tr>
                    <th className="px-4 py-2 font-medium">Trabajador</th>
                    <th className="px-4 py-2 font-medium">Contrato</th>
                    <th className="px-4 py-2 text-right font-medium">Días</th>
                    <th className="px-4 py-2 text-right font-medium">Haberes</th>
                    <th className="px-4 py-2 text-right font-medium">Descuentos</th>
                    <th className="px-4 py-2 text-right font-medium">Líquido</th>
                    <th className="px-4 py-2 font-medium">Estado</th>
                  </tr>
                </thead>
                <tbody>
                  {mes.filas.map((f) => (
                    <FilaTrabajador
                      key={f.trabajador.id}
                      fila={f}
                      periodo={periodo}
                      abierta={abierta === f.trabajador.id}
                      alternar={() => setAbierta((a) => (a === f.trabajador.id ? null : f.trabajador.id))}
                      puedeCalcular={mes.parametros.guardados}
                      accion={accion}
                    />
                  ))}
                </tbody>
              </table>
            </div>
          )}
          <p className="text-xs text-slate-500">
            El cálculo considera AFP, salud, seguro de cesantía, impuesto único, gratificación del art. 50, asignación familiar y los
            aportes del empleador de la reforma previsional. No considera pensionados, mayores de 65 años ni licencias médicas:
            ajusta esos casos a mano y revisa cada liquidación antes de emitirla.
          </p>
          <p className="text-xs text-slate-500">
            El archivo de Previred y el Libro de Remuneraciones Electrónico se arman con las liquidaciones emitidas. Pásalos por el
            validador de Previred y del portal de la DT antes de pagar o declarar: el aporte del empleador a la cuenta individual (0,1 %)
            no tiene un campo propio en los formatos que revisé, y el LRE todavía no tiene columnas para los aportes de la reforma.
          </p>
        </>
      )}
    </div>
  );
}

function Cifra({ titulo, valor, ayuda }: { titulo: string; valor: number; ayuda?: string }) {
  return (
    <div className="tarjeta">
      <p className="text-xs text-slate-500">{titulo}</p>
      <p className="text-lg font-semibold text-slate-900">{formatearPesos(valor)}</p>
      {ayuda && <p className="text-xs text-slate-400">{ayuda}</p>}
    </div>
  );
}

function FilaTrabajador({
  fila,
  periodo,
  abierta,
  alternar,
  puedeCalcular,
  accion,
}: {
  fila: Fila;
  periodo: string;
  abierta: boolean;
  alternar: () => void;
  puedeCalcular: boolean;
  accion: (fn: () => Promise<string | void>) => Promise<void>;
}) {
  const { trabajador: t, contrato: c, liquidacion: l } = fila;
  const crear = () =>
    accion(async () => {
      await api.post('/remuneraciones/liquidaciones', { trabajadorId: t.id, periodo, diasTrabajados: fila.diasSugeridos });
    });
  return (
    <>
      <tr className={`border-b border-slate-100 ${abierta ? 'bg-sky-50/40' : ''}`}>
        <td className="px-4 py-2">
          <Link to={`/rrhh/${t.id}`} className="font-medium text-sky-800 hover:underline">
            {t.nombre}
          </Link>
          <div className="text-xs text-slate-500">
            {formatearRut(t.rut)} · {c?.cargo ?? t.cargo}
          </div>
        </td>
        <td className="px-4 py-2">
          {c ? (
            <>
              {NOMBRE_TIPO_CONTRATO[c.tipo]}
              <div className="text-xs text-slate-500">Sueldo base {formatearPesos(c.sueldoBase)}</div>
            </>
          ) : (
            <Link to={`/rrhh/${t.id}?pestana=contratos`} className="text-amber-700 hover:underline">
              Sin contrato vigente
            </Link>
          )}
        </td>
        <td className="px-4 py-2 text-right">{l ? l.diasTrabajados : c ? fila.diasSugeridos : ''}</td>
        <td className="px-4 py-2 text-right whitespace-nowrap">{l ? formatearPesos(l.calculo.totalHaberes) : ''}</td>
        <td className="px-4 py-2 text-right whitespace-nowrap">{l ? formatearPesos(l.calculo.totalDescuentos) : ''}</td>
        <td className="px-4 py-2 text-right font-medium whitespace-nowrap">{l ? formatearPesos(l.calculo.liquido) : ''}</td>
        <td className="px-4 py-2 whitespace-nowrap">
          {l ? (
            <button className="text-left" onClick={alternar} aria-expanded={abierta}>
              <Insignia tono={l.estado === 'emitida' ? 'verde' : 'gris'}>{NOMBRE_ESTADO_LIQUIDACION[l.estado]}</Insignia>{' '}
              <span className="text-sky-800 hover:underline">{abierta ? 'Cerrar' : l.estado === 'borrador' ? 'Revisar' : 'Ver'}</span>
              {l.calculo.avisos.length > 0 && <span className="ml-1 text-amber-600" title={l.calculo.avisos.join(' ')}>⚠</span>}
            </button>
          ) : c && fila.diasSugeridos > 0 ? (
            <button className="text-sky-800 hover:underline disabled:text-slate-400" disabled={!puedeCalcular} onClick={() => void crear()}>
              Calcular
            </button>
          ) : null}
        </td>
      </tr>
      {abierta && l && (
        <tr className="border-b border-slate-200">
          <td colSpan={7} className="bg-slate-50/60 px-4 py-4">
            <DetalleLiquidacion key={`${l.id}-${l.estado}`} liquidacion={l} accion={accion} />
          </td>
        </tr>
      )}
    </>
  );
}

function DetalleLiquidacion({ liquidacion: l, accion }: { liquidacion: LiquidacionVista; accion: (fn: () => Promise<string | void>) => Promise<void> }) {
  const esBorrador = l.estado === 'borrador';
  const [dias, setDias] = useState(String(l.diasTrabajados));
  const [horas, setHoras] = useState(String(l.horasExtra));
  const [bonos, setBonos] = useState<Bono[]>(l.bonos);
  const [descuentos, setDescuentos] = useState<Descuento[]>(l.descuentos);

  const guardar = () =>
    accion(async () => {
      await api.put(`/remuneraciones/liquidaciones/${l.id}`, {
        diasTrabajados: Number(dias),
        horasExtra: Number(horas.replace(',', '.')) || 0,
        bonos: bonos.filter((b) => b.nombre.trim() || b.monto),
        descuentos: descuentos.filter((d) => d.nombre.trim() || d.monto),
      });
      return 'Liquidación recalculada.';
    });
  const emitir = () => {
    if (!window.confirm('¿Emitir esta liquidación? El trabajador la verá en su portal y ya no se podrá editar.')) return;
    void accion(async () => {
      await api.post(`/remuneraciones/liquidaciones/${l.id}/emitir`);
      return 'Liquidación emitida.';
    });
  };
  const eliminar = () => {
    if (!window.confirm('¿Eliminar este borrador?')) return;
    void accion(() => api.delete(`/remuneraciones/liquidaciones/${l.id}`));
  };
  const anular = () => {
    const motivo = window.prompt('¿Por qué se anula? Quedará en la liquidación y en la auditoría.');
    if (!motivo) return;
    void accion(async () => {
      await api.post(`/remuneraciones/liquidaciones/${l.id}/anular`, { motivo });
      return 'Liquidación anulada. Ya no se ve en el portal del trabajador; puedes calcularla de nuevo.';
    });
  };

  return (
    <div className="space-y-4">
      {l.calculo.avisos.length > 0 && (
        <Aviso tipo="info">
          <ul className="list-disc pl-4">
            {l.calculo.avisos.map((a) => (
              <li key={a}>{a}</li>
            ))}
          </ul>
        </Aviso>
      )}
      <div className="grid gap-4 lg:grid-cols-3">
        <Bloque titulo="Haberes" grupos={[['Imponibles', l.calculo.haberesImponibles], ['No imponibles', l.calculo.haberesNoImponibles]]} total={['Total haberes', l.calculo.totalHaberes]} />
        <Bloque titulo="Descuentos" grupos={[['Legales', l.calculo.descuentosLegales], ['Otros', l.calculo.otrosDescuentos]]} total={['Total descuentos', l.calculo.totalDescuentos]} />
        <Bloque titulo="Aportes del empleador" grupos={[['', l.calculo.aportesEmpleador]]} total={['Costo empresa', l.calculo.costoEmpresa]} />
      </div>

      {esBorrador && (
        <div className="tarjeta space-y-3">
          <h3 className="font-medium text-slate-900">Datos del mes</h3>
          <div className="flex flex-wrap gap-3">
            <label className="space-y-1 text-sm">
              <span className="block font-medium text-slate-700">Días trabajados</span>
              <input type="number" min={0} max={30} className="campo w-28" value={dias} onChange={(e) => setDias(e.target.value)} />
            </label>
            <label className="space-y-1 text-sm">
              <span className="block font-medium text-slate-700">Horas extra</span>
              <input type="number" min={0} step="0.5" className="campo w-28" value={horas} onChange={(e) => setHoras(e.target.value)} />
            </label>
          </div>
          <ListaConceptos
            titulo="Bonos y otros haberes"
            ayuda="Marca imponible los que pagan cotizaciones (bonos de producción, comisiones). Los no imponibles son reembolsos o viáticos."
            items={bonos}
            cambiar={setBonos}
            nuevo={{ nombre: '', monto: 0, imponible: true }}
            conImponible
          />
          <ListaConceptos
            titulo="Otros descuentos"
            ayuda="Anticipos, préstamos o cuotas pactadas con el trabajador."
            items={descuentos}
            cambiar={setDescuentos}
            nuevo={{ nombre: '', monto: 0 }}
          />
        </div>
      )}

      <div className="flex flex-wrap gap-2">
        {esBorrador && (
          <>
            <button className="boton-secundario" onClick={() => void guardar()}>
              Recalcular
            </button>
            <button className="boton" onClick={emitir}>
              Emitir
            </button>
          </>
        )}
        <a className="boton-secundario" href={`/api/remuneraciones/liquidaciones/${l.id}/pdf`} target="_blank" rel="noreferrer">
          {esBorrador ? 'Ver borrador en PDF' : 'Descargar PDF'}
        </a>
        {esBorrador ? (
          <button className="boton-secundario ml-auto text-red-700" onClick={eliminar}>
            Eliminar borrador
          </button>
        ) : (
          <button className="boton-secundario ml-auto text-red-700" onClick={anular}>
            Anular
          </button>
        )}
      </div>
    </div>
  );
}

function Bloque({ titulo, grupos, total }: { titulo: string; grupos: [string, Linea[]][]; total: [string, number] }) {
  return (
    <div className="tarjeta space-y-2 text-sm">
      <h3 className="font-medium text-slate-900">{titulo}</h3>
      {grupos
        .filter(([, lineas]) => lineas.length)
        .map(([nombre, lineas]) => (
          <div key={nombre} className="space-y-1">
            {nombre && <p className="text-xs font-medium tracking-wide text-slate-500 uppercase">{nombre}</p>}
            {lineas.map((ln, i) => (
              <div key={i} className="flex justify-between gap-3">
                <span className="text-slate-700">{ln.concepto}</span>
                <span className="whitespace-nowrap">{formatearPesos(ln.monto)}</span>
              </div>
            ))}
          </div>
        ))}
      <div className="flex justify-between gap-3 border-t border-slate-200 pt-2 font-medium">
        <span>{total[0]}</span>
        <span>{formatearPesos(total[1])}</span>
      </div>
    </div>
  );
}

function ListaConceptos<T extends { nombre: string; monto: number; imponible?: boolean }>({
  titulo,
  ayuda,
  items,
  cambiar,
  nuevo,
  conImponible,
}: {
  titulo: string;
  ayuda: string;
  items: T[];
  cambiar: (v: T[]) => void;
  nuevo: T;
  conImponible?: boolean;
}) {
  const editar = (i: number, cambio: Partial<T>) => cambiar(items.map((x, k) => (k === i ? { ...x, ...cambio } : x)));
  return (
    <div className="space-y-2">
      <div>
        <p className="text-sm font-medium text-slate-700">{titulo}</p>
        <p className="text-xs text-slate-500">{ayuda}</p>
      </div>
      {items.map((it, i) => (
        <div key={i} className="flex flex-wrap items-center gap-2">
          <input className="campo w-64" placeholder="Concepto" value={it.nombre} onChange={(e) => editar(i, { nombre: e.target.value } as Partial<T>)} />
          <input
            type="number"
            min={0}
            className="campo w-36"
            placeholder="Monto"
            value={it.monto || ''}
            onChange={(e) => editar(i, { monto: Math.round(Number(e.target.value)) || 0 } as Partial<T>)}
          />
          {conImponible && (
            <label className="flex items-center gap-1 text-sm text-slate-700">
              <input type="checkbox" checked={!!it.imponible} onChange={(e) => editar(i, { imponible: e.target.checked } as Partial<T>)} />
              Imponible
            </label>
          )}
          <button className="text-sm text-red-700 hover:underline" onClick={() => cambiar(items.filter((_, k) => k !== i))}>
            Quitar
          </button>
        </div>
      ))}
      <button className="text-sm text-sky-800 hover:underline" onClick={() => cambiar([...items, { ...nuevo }])}>
        + Agregar
      </button>
    </div>
  );
}

// ─── Parámetros ──────────────────────────────────────────────────────────────

type Valores = Record<string, string>;

const CAMPOS_GENERALES: [keyof Parametros, string, string][] = [
  ['uf', 'UF (último día del mes)', 'Pesos con decimales'],
  ['utm', 'UTM del mes', 'Pesos'],
  ['ingresoMinimo', 'Ingreso mínimo mensual', 'Pesos'],
  ['topeAfpUf', 'Tope imponible AFP y salud (UF)', ''],
  ['topeAfcUf', 'Tope imponible seguro de cesantía (UF)', ''],
];
const CAMPOS_EMPLEADOR: [keyof Parametros, string][] = [
  ['sis', 'Seguro de invalidez y sobrevivencia (SIS)'],
  ['cuentaIndividualEmpleador', 'Reforma: cuenta individual'],
  ['expectativaVida', 'Reforma: compensación por expectativa de vida'],
  ['rentabilidadProtegida', 'Reforma: aporte con rentabilidad protegida'],
  ['mutual', 'Mutual o ISL (básica más adicional)'],
  ['afcIndefinidoTrabajador', 'Cesantía indefinido, trabajador'],
  ['afcIndefinidoEmpleador', 'Cesantía indefinido, empleador'],
  ['afcPlazoEmpleador', 'Cesantía plazo fijo u obra, empleador'],
];

const aTexto = (n: number | null) => (n === null ? '' : String(n).replace('.', ','));
const aNumero = (s: string) => Number(s.trim().replace(/\./g, '').replace(',', '.'));
// La UF y los porcentajes usan coma decimal; los pesos pueden venir con puntos de miles.
const aDecimal = (s: string) => Number(s.trim().replace(',', '.'));

function FormularioParametros({ periodo, alGuardar }: { periodo: string; alGuardar: (texto: string) => void }) {
  const [datos, setDatos] = useState<RespuestaParametros | null>(null);
  const [v, setV] = useState<Valores>({});
  const [tramos, setTramos] = useState<{ hasta: string; monto: string }[]>([]);
  const [empresa, setEmpresa] = useState({ organismoLey16744: '0', ccaf: '0', comunaServicios: '' });
  const [error, setError] = useState<string | null>(null);
  const [guardando, setGuardando] = useState(false);

  useEffect(() => {
    setDatos(null);
    api
      .get<RespuestaParametros>(`/remuneraciones/parametros/${periodo}`)
      .then((r) => {
        setDatos(r);
        const p = r.valores;
        setV({
          uf: aTexto(p.uf),
          utm: String(p.utm),
          ingresoMinimo: String(p.ingresoMinimo),
          topeAfpUf: aTexto(p.topeAfpUf),
          topeAfcUf: aTexto(p.topeAfcUf),
          ...Object.fromEntries(CAMPOS_EMPLEADOR.map(([k]) => [k, aTexto(p[k] as number)])),
          ...Object.fromEntries(AFPS.map((a) => [`afp_${a}`, aTexto(p.tasasAfp[a])])),
        });
        setTramos(p.asignacionFamiliar.map((t) => ({ hasta: t.hasta === null ? '' : String(t.hasta), monto: String(t.monto) })));
        setEmpresa({
          organismoLey16744: String(p.organismoLey16744 ?? 0),
          ccaf: String(p.ccaf ?? 0),
          comunaServicios: p.comunaServicios ? String(p.comunaServicios) : '',
        });
      })
      .catch((err) => setError(mensajeDeError(err)));
  }, [periodo]);

  if (!datos) return error ? <Aviso>{error}</Aviso> : <Cargando />;

  const campo = (k: string) => ({ value: v[k] ?? '', onChange: (e: ChangeEvent<HTMLInputElement>) => setV({ ...v, [k]: e.target.value }) });

  async function guardar(e: FormEvent) {
    e.preventDefault();
    setError(null);
    setGuardando(true);
    const valores = {
      uf: aDecimal(v.uf ?? ''),
      utm: aNumero(v.utm ?? ''),
      ingresoMinimo: aNumero(v.ingresoMinimo ?? ''),
      topeAfpUf: aDecimal(v.topeAfpUf ?? ''),
      topeAfcUf: aDecimal(v.topeAfcUf ?? ''),
      ...Object.fromEntries(CAMPOS_EMPLEADOR.map(([k]) => [k, aDecimal(v[k] ?? '')])),
      tasasAfp: Object.fromEntries(AFPS.map((a) => [a, aDecimal(v[`afp_${a}`] ?? '')])),
      asignacionFamiliar: tramos.map((t) => ({ hasta: t.hasta.trim() ? aNumero(t.hasta) : null, monto: aNumero(t.monto) || 0 })),
      organismoLey16744: Number(empresa.organismoLey16744),
      ccaf: Number(empresa.ccaf),
      comunaServicios: empresa.comunaServicios.trim() ? aNumero(empresa.comunaServicios) : null,
    };
    try {
      const r = await api.put<{ recalculadas: number }>(`/remuneraciones/parametros/${periodo}`, valores);
      setDatos({ ...datos!, guardados: true, origen: `Guardados para ${nombrePeriodo(periodo)}` });
      alGuardar(r.recalculadas ? `Parámetros guardados. Se recalcularon ${r.recalculadas} borradores.` : 'Parámetros guardados.');
    } catch (err) {
      setError(mensajeDeError(err));
    } finally {
      setGuardando(false);
    }
  }

  return (
    <form className="tarjeta space-y-4" onSubmit={(e) => void guardar(e)}>
      <div>
        <h2 className="font-medium text-slate-900">Parámetros de {nombrePeriodo(periodo)}</h2>
        <p className="text-sm text-slate-600">
          {datos.origen}. Compáralos con los indicadores previsionales que publica Previred para el mes y corrige lo que haya
          cambiado. Porcentajes con coma decimal.
        </p>
      </div>
      {!datos.guardados && <Aviso tipo="info">Estos valores aún no están guardados para este mes.</Aviso>}
      {error && <Aviso>{error}</Aviso>}

      <div className="grid gap-3 sm:grid-cols-3 lg:grid-cols-5">
        {CAMPOS_GENERALES.map(([k, etiqueta, ayuda]) => (
          <label key={k} className="space-y-1 text-sm">
            <span className="block font-medium text-slate-700">{etiqueta}</span>
            <input className="campo" inputMode="decimal" required {...campo(k)} />
            {ayuda && <span className="text-xs text-slate-500">{ayuda}</span>}
          </label>
        ))}
      </div>

      <div>
        <p className="mb-2 text-sm font-medium text-slate-700">Tasa AFP de cargo del trabajador (10 % más comisión), en %</p>
        <div className="grid gap-3 sm:grid-cols-4 lg:grid-cols-7">
          {AFPS.map((a) => (
            <label key={a} className="space-y-1 text-sm">
              <span className="block text-slate-700">{NOMBRE_AFP[a]}</span>
              <input className="campo" inputMode="decimal" required {...campo(`afp_${a}`)} />
            </label>
          ))}
        </div>
      </div>

      <div>
        <p className="mb-2 text-sm font-medium text-slate-700">Seguro de cesantía y aportes del empleador, en %</p>
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          {CAMPOS_EMPLEADOR.map(([k, etiqueta]) => (
            <label key={k} className="space-y-1 text-sm">
              <span className="block text-slate-700">{etiqueta}</span>
              <input className="campo" inputMode="decimal" required {...campo(k)} />
            </label>
          ))}
        </div>
      </div>

      <div>
        <p className="mb-2 text-sm font-medium text-slate-700">Asignación familiar por carga, según la renta del trabajador</p>
        <div className="space-y-2">
          {tramos.map((t, i) => (
            <div key={i} className="flex flex-wrap items-center gap-2 text-sm">
              <span className="w-16 text-slate-500">Tramo {String.fromCharCode(65 + i)}</span>
              <span>hasta</span>
              <input
                className="campo w-36"
                inputMode="numeric"
                placeholder="Sin tope"
                value={t.hasta}
                onChange={(e) => setTramos(tramos.map((x, k) => (k === i ? { ...x, hasta: e.target.value } : x)))}
              />
              <span>paga</span>
              <input
                className="campo w-32"
                inputMode="numeric"
                value={t.monto}
                onChange={(e) => setTramos(tramos.map((x, k) => (k === i ? { ...x, monto: e.target.value } : x)))}
              />
              <span>por carga</span>
            </div>
          ))}
        </div>
      </div>

      <div>
        <p className="mb-2 text-sm font-medium text-slate-700">Datos de la empresa para Previred y el Libro de Remuneraciones Electrónico</p>
        <div className="grid gap-3 sm:grid-cols-3">
          <label className="space-y-1 text-sm">
            <span className="block text-slate-700">Accidentes del trabajo (Ley 16.744)</span>
            <select className="campo" value={empresa.organismoLey16744} onChange={(e) => setEmpresa({ ...empresa, organismoLey16744: e.target.value })}>
              {ORGANISMOS_LEY_16744.map((n, i) => (
                <option key={n} value={i}>
                  {n}
                </option>
              ))}
            </select>
          </label>
          <label className="space-y-1 text-sm">
            <span className="block text-slate-700">Caja de compensación</span>
            <select className="campo" value={empresa.ccaf} onChange={(e) => setEmpresa({ ...empresa, ccaf: e.target.value })}>
              {CAJAS_COMPENSACION.map((n, i) => (
                <option key={n} value={i}>
                  {n}
                </option>
              ))}
            </select>
          </label>
          <label className="space-y-1 text-sm">
            <span className="block text-slate-700">Comuna donde se trabaja (código DT)</span>
            <input
              className="campo"
              inputMode="numeric"
              placeholder="Ej.: 13101 para Santiago"
              value={empresa.comunaServicios}
              onChange={(e) => setEmpresa({ ...empresa, comunaServicios: e.target.value })}
            />
            <span className="text-xs text-slate-500">Está en la tabla de comunas del manual del LRE de la Dirección del Trabajo.</span>
          </label>
        </div>
      </div>

      <div className="flex items-center gap-3">
        <button className="boton" disabled={guardando}>
          {guardando ? 'Guardando…' : 'Guardar parámetros'}
        </button>
        <span className="text-xs text-slate-500">Valores de partida: {datos.referencia}.</span>
      </div>
    </form>
  );
}
