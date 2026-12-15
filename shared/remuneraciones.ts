import { z } from 'zod';
import { sumarDias } from './formato.ts';
import {
  AFPS,
  aniosSinFeriados,
  causalTermino,
  CODIGOS_CAUSAL,
  esFeriado,
  sumarAnios,
  type Afp,
  type Gratificacion,
  type SistemaSalud,
  type TipoContrato,
} from './rrhh.ts';

/**
 * Remuneraciones de Chile: parámetros del mes y cálculo de la liquidación de sueldo.
 *
 * Los valores legales (UF, UTM, topes, tasas) cambian cada mes, así que se guardan por mes y
 * se revisan contra los indicadores de Previred antes de emitir. Lo que no cambia seguido
 * (la tabla del impuesto único en UTM, el 7 % de salud) vive aquí.
 */

// ─── Parámetros del mes ──────────────────────────────────────────────────────

const porcentaje = z.number().min(0, 'No puede ser negativo').max(30, 'Revisa el porcentaje');
const pesos = z.number().int('Va en pesos, sin decimales').positive('Falta el valor');

export const parametrosSchema = z.object({
  /** UF del último día del mes. */
  uf: z.number().positive('Falta la UF').max(1_000_000),
  utm: pesos,
  ingresoMinimo: pesos,
  topeAfpUf: z.number().positive().max(500),
  topeAfcUf: z.number().positive().max(500),
  /** Tasa de la AFP de cargo del trabajador (10 % más la comisión), en %. */
  tasasAfp: z.object(Object.fromEntries(AFPS.map((a) => [a, porcentaje])) as Record<Afp, typeof porcentaje>),
  /** Aportes del empleador, en %. */
  sis: porcentaje,
  cuentaIndividualEmpleador: porcentaje,
  expectativaVida: porcentaje,
  rentabilidadProtegida: porcentaje,
  /** Cotización de la mutual o ISL: básica más la adicional de la empresa. */
  mutual: porcentaje,
  afcIndefinidoTrabajador: porcentaje,
  afcIndefinidoEmpleador: porcentaje,
  afcPlazoEmpleador: porcentaje,
  /** Tramos de asignación familiar: hasta qué renta, y el monto por carga. El último va sin tope y con monto 0. */
  asignacionFamiliar: z
    .array(z.object({ hasta: z.number().int().positive().nullable(), monto: z.number().int().min(0) }))
    .min(1)
    .max(6),
  /** Organismo de la Ley 16.744 (accidentes del trabajo): 0 ISL, 1 ACHS, 2 Mutual CChC, 3 IST. */
  organismoLey16744: z.number().int().min(0).max(3).default(0),
  /** Caja de compensación: 0 sin caja, 1 Los Andes, 2 La Araucana, 3 Los Héroes, 4 18 de Septiembre. */
  ccaf: z.number().int().min(0).max(4).default(0),
  /** Comuna donde se prestan los servicios, con el código de comuna de la DT (13101 = Santiago). Lo pide el LRE. */
  comunaServicios: z.number().int().min(1101, 'Revisa el código de comuna').max(16999, 'Revisa el código de comuna').nullable().default(null),
});
export type Parametros = z.infer<typeof parametrosSchema>;

/**
 * Valores de partida: los indicadores de Previred para las remuneraciones de noviembre de 2026.
 * Al abrir un mes nuevo se copian los del último mes guardado; estos solo se usan la primera vez.
 */
export const REFERENCIA = {
  periodo: '2026-11',
  fuente: 'Indicadores previsionales de Previred para las remuneraciones de noviembre de 2026',
  valores: {
    uf: 41439.89,
    utm: 72440,
    ingresoMinimo: 553553,
    topeAfpUf: 90,
    topeAfcUf: 135.2,
    tasasAfp: { capital: 11.44, cuprum: 11.44, habitat: 11.27, modelo: 10.58, planvital: 11.16, provida: 11.45, uno: 10.46 },
    sis: 1.79,
    cuentaIndividualEmpleador: 0.1,
    expectativaVida: 0.71,
    rentabilidadProtegida: 0.9,
    mutual: 0.93,
    afcIndefinidoTrabajador: 0.6,
    afcIndefinidoEmpleador: 2.4,
    afcPlazoEmpleador: 3,
    asignacionFamiliar: [
      { hasta: 649039, monto: 22601 },
      { hasta: 947990, monto: 13870 },
      { hasta: 1478539, monto: 4382 },
      { hasta: null, monto: 0 },
    ],
    organismoLey16744: 0,
    ccaf: 0,
    comunaServicios: null,
  } satisfies Parametros,
};

/** Cotización legal de salud, en %. */
export const SALUD_LEGAL = 7;

/**
 * Impuesto único de segunda categoría, tabla mensual en UTM (art. 43 de la Ley sobre Impuesto a
 * la Renta): hasta cuántas UTM, factor y cantidad a rebajar en UTM.
 */
export const TRAMOS_IMPUESTO: [hasta: number, factor: number, rebaja: number][] = [
  [13.5, 0, 0],
  [30, 0.04, 0.54],
  [50, 0.08, 1.74],
  [70, 0.135, 4.49],
  [90, 0.23, 11.14],
  [120, 0.304, 17.8],
  [310, 0.35, 23.32],
  [Infinity, 0.4, 38.82],
];

export function impuestoUnico(baseTributable: number, utm: number): number {
  if (baseTributable <= 0) return 0;
  const enUtm = baseTributable / utm;
  const [, factor, rebaja] = TRAMOS_IMPUESTO.find(([hasta]) => enUtm <= hasta)!;
  return Math.max(0, Math.round(baseTributable * factor - rebaja * utm));
}

// ─── Datos de cada liquidación ───────────────────────────────────────────────

const monto = z.number().int('Va en pesos, sin decimales').min(0).max(100_000_000);
const concepto = z.string().trim().min(1, 'Ponle nombre al concepto').max(60);

export const liquidacionSchema = z.object({
  diasTrabajados: z.number().int('Van días enteros').min(0).max(30, 'Un mes se cuenta como 30 días'),
  horasExtra: z.number().min(0).max(200, 'Revisa las horas extra').default(0),
  bonos: z.array(z.object({ nombre: concepto, monto, imponible: z.boolean() })).max(20).default([]),
  descuentos: z.array(z.object({ nombre: concepto, monto })).max(20).default([]),
});
export type DatosLiquidacion = z.infer<typeof liquidacionSchema>;

export const ESTADOS_LIQUIDACION = ['borrador', 'emitida', 'anulada'] as const;
export type EstadoLiquidacion = (typeof ESTADOS_LIQUIDACION)[number];
export const NOMBRE_ESTADO_LIQUIDACION: Record<EstadoLiquidacion, string> = {
  borrador: 'Borrador',
  emitida: 'Emitida',
  anulada: 'Anulada',
};

/** Lo que el cálculo necesita del contrato y de la ficha. */
export interface EntradaLiquidacion extends DatosLiquidacion {
  contrato: {
    tipo: TipoContrato;
    sueldoBase: number;
    jornadaHoras: number;
    gratificacion: Gratificacion;
    colacion: number;
    movilizacion: number;
  };
  trabajador: {
    afp: Afp | null;
    salud: SistemaSalud;
    isapre: string | null;
    planIsapreUf: number | null;
    cargasFamiliares: number;
  };
}

export interface Linea {
  concepto: string;
  monto: number;
}

export interface Calculo {
  haberesImponibles: Linea[];
  haberesNoImponibles: Linea[];
  descuentosLegales: Linea[];
  otrosDescuentos: Linea[];
  aportesEmpleador: Linea[];
  totalImponible: number;
  totalNoImponible: number;
  totalHaberes: number;
  /** Asignación familiar: la paga el Estado a través del empleador (se rebaja de las cotizaciones). */
  asignacionFamiliar: number;
  baseAfp: number;
  baseAfc: number;
  /** AFP, salud y seguro de cesantía del trabajador. */
  cotizacionesTrabajador: number;
  baseTributable: number;
  impuesto: number;
  totalDescuentosLegales: number;
  totalOtrosDescuentos: number;
  totalDescuentos: number;
  liquido: number;
  totalAportes: number;
  /** Lo que cuesta el trabajador a la empresa, sin la asignación familiar. */
  costoEmpresa: number;
  /** Cada monto por separado, para el libro, Previred y el LRE. */
  montos: Montos;
  avisos: string[];
}

export interface Montos {
  sueldo: number;
  horasExtra: number;
  bonosImponibles: number;
  gratificacion: number;
  colacion: number;
  movilizacion: number;
  bonosNoImponibles: number;
  afp: number;
  /** El 7 % legal, a Fonasa o a la isapre. */
  salud: number;
  adicionalIsapre: number;
  afcTrabajador: number;
  sis: number;
  cuentaIndividual: number;
  expectativaVida: number;
  rentabilidadProtegida: number;
  afcEmpleador: number;
  mutual: number;
}

const sumar = (lineas: Linea[]) => lineas.reduce((s, l) => s + l.monto, 0);
const pct = (base: number, tasa: number) => Math.round((base * tasa) / 100);

/** Valor de la hora extra con el recargo legal de 50 % (art. 32): sueldo semanal dividido por la jornada. */
export function valorHoraExtra(sueldoBase: number, jornadaHoras: number): number {
  if (jornadaHoras <= 0) return 0;
  return ((sueldoBase / 30) * 28) / (4 * jornadaHoras) * 1.5;
}

/** Tope mensual de la gratificación del art. 50: 4,75 ingresos mínimos al año. */
export function topeGratificacion(ingresoMinimo: number): number {
  return Math.round((4.75 * ingresoMinimo) / 12);
}

/** Calcula una liquidación de sueldo. No toca la base: es la misma cuenta en la página y en el servidor. */
export function calcularLiquidacion(e: EntradaLiquidacion, p: Parametros): Calculo {
  const avisos: string[] = [];
  const { contrato: c, trabajador: t } = e;
  const proporcion = e.diasTrabajados / 30;

  // Haberes imponibles
  const imponibles: Linea[] = [];
  const sueldo = Math.round(c.sueldoBase * proporcion);
  imponibles.push({ concepto: e.diasTrabajados === 30 ? 'Sueldo base' : `Sueldo base (${e.diasTrabajados} días)`, monto: sueldo });
  let montoExtra = 0;
  if (e.horasExtra > 0) {
    montoExtra = Math.round(valorHoraExtra(c.sueldoBase, c.jornadaHoras) * e.horasExtra);
    imponibles.push({ concepto: `Horas extra (${String(e.horasExtra).replace('.', ',')} h al 50 %)`, monto: montoExtra });
  }
  for (const b of e.bonos.filter((b) => b.imponible && b.monto > 0)) imponibles.push({ concepto: b.nombre, monto: b.monto });
  let grat = 0;
  if (c.gratificacion === 'art50') {
    const base = sumar(imponibles);
    grat = Math.min(Math.round(base * 0.25), topeGratificacion(p.ingresoMinimo));
    if (grat > 0) imponibles.push({ concepto: 'Gratificación legal (art. 50)', monto: grat });
  }
  const totalImponible = sumar(imponibles);
  if (c.jornadaHoras > 30 && sueldo < Math.round(p.ingresoMinimo * proporcion)) {
    avisos.push('El sueldo base queda bajo el ingreso mínimo mensual.');
  }

  // Haberes no imponibles
  const noImponibles: Linea[] = [];
  const colacion = Math.round(c.colacion * proporcion);
  const movilizacion = Math.round(c.movilizacion * proporcion);
  if (colacion > 0) noImponibles.push({ concepto: 'Asignación de colación', monto: colacion });
  if (movilizacion > 0) noImponibles.push({ concepto: 'Asignación de movilización', monto: movilizacion });
  for (const b of e.bonos.filter((b) => !b.imponible && b.monto > 0)) noImponibles.push({ concepto: b.nombre, monto: b.monto });
  let asignacionFamiliar = 0;
  if (t.cargasFamiliares > 0) {
    const tramo = p.asignacionFamiliar.find((tr) => tr.hasta === null || totalImponible <= tr.hasta);
    asignacionFamiliar = (tramo?.monto ?? 0) * t.cargasFamiliares;
    if (asignacionFamiliar > 0) {
      noImponibles.push({ concepto: `Asignación familiar (${t.cargasFamiliares} ${t.cargasFamiliares === 1 ? 'carga' : 'cargas'})`, monto: asignacionFamiliar });
    }
  }
  const totalNoImponible = sumar(noImponibles);

  // Descuentos legales
  const topeAfp = Math.round(p.topeAfpUf * p.uf);
  const topeAfc = Math.round(p.topeAfcUf * p.uf);
  const baseAfp = Math.min(totalImponible, topeAfp);
  const baseAfc = Math.min(totalImponible, topeAfc);
  const legales: Linea[] = [];
  let afp = 0;
  if (t.afp) {
    afp = pct(baseAfp, p.tasasAfp[t.afp]);
    legales.push({ concepto: `AFP ${NOMBRE_AFP_CORTO[t.afp]} (${formatoTasa(p.tasasAfp[t.afp])})`, monto: afp });
  } else {
    avisos.push('La ficha no tiene AFP: no se descuenta cotización previsional.');
  }
  const saludLegal = pct(baseAfp, SALUD_LEGAL);
  let adicionalIsapre = 0;
  if (t.salud === 'isapre') {
    legales.push({ concepto: `Isapre ${t.isapre ?? ''} (7 %)`.replace('  ', ' '), monto: saludLegal });
    if (t.planIsapreUf) {
      adicionalIsapre = Math.max(0, Math.round(t.planIsapreUf * p.uf) - saludLegal);
      if (adicionalIsapre > 0) legales.push({ concepto: `Adicional plan isapre (${String(t.planIsapreUf).replace('.', ',')} UF)`, monto: adicionalIsapre });
    } else {
      avisos.push('La ficha no tiene el valor del plan de isapre: se descuenta solo el 7 %.');
    }
  } else {
    legales.push({ concepto: 'Fonasa (7 %)', monto: saludLegal });
  }
  const afcTrabajador = c.tipo === 'indefinido' ? pct(baseAfc, p.afcIndefinidoTrabajador) : 0;
  if (afcTrabajador > 0) legales.push({ concepto: `Seguro de cesantía (${formatoTasa(p.afcIndefinidoTrabajador)})`, monto: afcTrabajador });
  // El adicional de isapre no rebaja impuestos: solo el 7 % legal.
  const baseTributable = Math.max(0, totalImponible - afp - saludLegal - afcTrabajador);
  const impuesto = impuestoUnico(baseTributable, p.utm);
  if (impuesto > 0) legales.push({ concepto: 'Impuesto único', monto: impuesto });
  const totalDescuentosLegales = sumar(legales);

  const otros: Linea[] = e.descuentos.filter((d) => d.monto > 0).map((d) => ({ concepto: d.nombre, monto: d.monto }));
  const totalOtrosDescuentos = sumar(otros);
  const totalHaberes = totalImponible + totalNoImponible;
  const totalDescuentos = totalDescuentosLegales + totalOtrosDescuentos;
  const liquido = totalHaberes - totalDescuentos;
  if (liquido < 0) avisos.push('Los descuentos superan los haberes: el líquido queda negativo.');
  else if (totalOtrosDescuentos > 0 && totalOtrosDescuentos > Math.round(totalHaberes * 0.15)) {
    avisos.push('Los otros descuentos pasan del 15 % de la remuneración (art. 58): revisa que el trabajador los haya pactado por escrito.');
  }

  // Aportes del empleador
  const aportes: Linea[] = [];
  const sis = t.afp ? pct(baseAfp, p.sis) : 0;
  const cuentaIndividual = t.afp ? pct(baseAfp, p.cuentaIndividualEmpleador) : 0;
  const expectativaVida = t.afp ? pct(baseAfp, p.expectativaVida) : 0;
  const rentabilidadProtegida = t.afp ? pct(baseAfp, p.rentabilidadProtegida) : 0;
  if (t.afp) {
    aportes.push({ concepto: `Seguro de invalidez y sobrevivencia (${formatoTasa(p.sis)})`, monto: sis });
    aportes.push({ concepto: `Cuenta individual del trabajador (${formatoTasa(p.cuentaIndividualEmpleador)})`, monto: cuentaIndividual });
    aportes.push({ concepto: `Compensación por expectativa de vida (${formatoTasa(p.expectativaVida)})`, monto: expectativaVida });
    aportes.push({ concepto: `Aporte con rentabilidad protegida (${formatoTasa(p.rentabilidadProtegida)})`, monto: rentabilidadProtegida });
  }
  const tasaAfcEmpleador = c.tipo === 'indefinido' ? p.afcIndefinidoEmpleador : p.afcPlazoEmpleador;
  const afcEmpleador = pct(baseAfc, tasaAfcEmpleador);
  const mutual = pct(baseAfp, p.mutual);
  aportes.push({ concepto: `Seguro de cesantía empleador (${formatoTasa(tasaAfcEmpleador)})`, monto: afcEmpleador });
  aportes.push({ concepto: `Mutual de seguridad (${formatoTasa(p.mutual)})`, monto: mutual });
  const aportesEmpleador = aportes.filter((a) => a.monto > 0);
  const totalAportes = sumar(aportesEmpleador);

  return {
    haberesImponibles: imponibles,
    haberesNoImponibles: noImponibles,
    descuentosLegales: legales,
    otrosDescuentos: otros,
    aportesEmpleador,
    totalImponible,
    totalNoImponible,
    totalHaberes,
    asignacionFamiliar,
    baseAfp,
    baseAfc,
    cotizacionesTrabajador: afp + saludLegal + adicionalIsapre + afcTrabajador,
    baseTributable,
    impuesto,
    totalDescuentosLegales,
    totalOtrosDescuentos,
    totalDescuentos,
    liquido,
    totalAportes,
    costoEmpresa: totalHaberes - asignacionFamiliar + totalAportes,
    montos: {
      sueldo,
      horasExtra: montoExtra,
      bonosImponibles: sumar(e.bonos.filter((b) => b.imponible && b.monto > 0).map((b) => ({ concepto: b.nombre, monto: b.monto }))),
      gratificacion: grat,
      colacion,
      movilizacion,
      bonosNoImponibles: sumar(e.bonos.filter((b) => !b.imponible && b.monto > 0).map((b) => ({ concepto: b.nombre, monto: b.monto }))),
      afp,
      salud: saludLegal,
      adicionalIsapre,
      afcTrabajador,
      sis,
      cuentaIndividual,
      expectativaVida,
      rentabilidadProtegida,
      afcEmpleador,
      mutual,
    },
    avisos,
  };
}

const NOMBRE_AFP_CORTO: Record<Afp, string> = {
  capital: 'Capital',
  cuprum: 'Cuprum',
  habitat: 'Habitat',
  modelo: 'Modelo',
  planvital: 'PlanVital',
  provida: 'ProVida',
  uno: 'Uno',
};

export function formatoTasa(tasa: number): string {
  return `${String(tasa).replace('.', ',')} %`;
}

/**
 * Días a pagar en un mes: 30 si trabajó el mes completo; si entró o salió a mitad de mes, los
 * días calendario trabajados (sin pasar de 30).
 */
export function diasDelMes(periodo: string, inicio: string, termino: string | null): number {
  const [a, m] = periodo.split('-').map(Number) as [number, number];
  const primero = `${periodo}-01`;
  const ultimoDia = new Date(Date.UTC(a, m, 0)).getUTCDate();
  const ultimo = `${periodo}-${String(ultimoDia).padStart(2, '0')}`;
  if (inicio > ultimo || (termino && termino < primero)) return 0;
  const desde = inicio > primero ? inicio : primero;
  const hasta = termino && termino < ultimo ? termino : ultimo;
  if (desde === primero && hasta === ultimo) return 30;
  const dias = (Date.parse(hasta) - Date.parse(desde)) / 86_400_000 + 1;
  return Math.min(30, Math.round(dias));
}

export const ORGANISMOS_LEY_16744 = ['Instituto de Seguridad Laboral (ISL)', 'ACHS', 'Mutual de Seguridad CChC', 'IST'] as const;
export const CAJAS_COMPENSACION = ['Sin caja de compensación', 'Los Andes', 'La Araucana', 'Los Héroes', '18 de Septiembre'] as const;

// ─── Finiquito ───────────────────────────────────────────────────────────────

export const finiquitoSchema = z.object({
  causal: z.number().int().refine((c) => CODIGOS_CAUSAL.includes(c), 'Elige la causal de término'),
  /** Si el empleador avisó con 30 días de anticipación (art. 162); si no, se paga el mes de aviso. */
  avisoPrevioDado: z.boolean().default(false),
  /** Última remuneración mensual (art. 172): sueldo, gratificación mensual, colación, movilización y bonos fijos. */
  remuneracion: z.number().int('Va en pesos, sin decimales').positive('Falta la última remuneración').max(100_000_000),
  /** Días hábiles de feriado sin usar (saldo de vacaciones). */
  diasFeriado: z.number().min(0).max(400),
  otrosHaberes: z.array(z.object({ nombre: concepto, monto })).max(10).default([]),
  descuentos: z.array(z.object({ nombre: concepto, monto })).max(10).default([]),
});
export type DatosFiniquito = z.infer<typeof finiquitoSchema>;

/** Años de servicio y aviso previo: hasta 90 UF de base (art. 172) y 11 años (art. 163). */
export const TOPE_BASE_INDEMNIZACION_UF = 90;
export const TOPE_ANIOS_INDEMNIZACION = 11;

export interface CalculoFiniquito {
  aniosServicio: number;
  /** Años que se pagan: los completos, más uno si la fracción pasa de seis meses, con tope de 11. */
  aniosIndemnizados: number;
  baseIndemnizacion: number;
  indemnizacionAnios: number;
  avisoPrevio: number;
  /** El feriado se paga en días corridos: los hábiles pendientes, más los sábados, domingos y feriados que caen entre medio. */
  diasFeriadoCorridos: number;
  feriado: number;
  haberes: Linea[];
  descuentos: Linea[];
  totalHaberes: number;
  totalDescuentos: number;
  total: number;
  avisos: string[];
}

function sumarMeses(dia: string, meses: number): string {
  const [a, m, d] = dia.split('-').map(Number) as [number, number, number];
  const total = a * 12 + (m - 1) + meses;
  const anio = Math.floor(total / 12);
  const mes = (total % 12) + 1;
  const ultimo = new Date(Date.UTC(anio, mes, 0)).getUTCDate();
  return `${anio}-${String(mes).padStart(2, '0')}-${String(Math.min(d, ultimo)).padStart(2, '0')}`;
}

/** Días corridos que cubren `habiles` días hábiles contados desde el día siguiente al término. */
export function feriadoEnDiasCorridos(termino: string, habiles: number): number {
  if (habiles <= 0) return 0;
  const enteros = Math.floor(habiles);
  let contados = 0;
  let corridos = 0;
  let dia = termino;
  while (contados < enteros) {
    dia = sumarDias(dia, 1);
    corridos++;
    const dow = new Date(`${dia}T12:00:00Z`).getUTCDay();
    if (dow !== 0 && dow !== 6 && !esFeriado(dia)) contados++;
  }
  return Math.round((corridos + (habiles - enteros)) * 100) / 100;
}

export function calcularFiniquito(
  e: DatosFiniquito & { fechaIngreso: string; fechaTermino: string; uf: number },
): CalculoFiniquito {
  const avisos: string[] = [];
  const causal = causalTermino(e.causal);
  // Años completos de servicio hasta el último día trabajado (incluido).
  const finServicio = sumarDias(e.fechaTermino, 1);
  let aniosServicio = 0;
  while (sumarAnios(e.fechaIngreso, aniosServicio + 1) <= finServicio) aniosServicio++;
  const fraccion = finServicio > sumarMeses(sumarAnios(e.fechaIngreso, aniosServicio), 6);
  let aniosIndemnizados = 0;
  if (causal?.indemniza) {
    if (aniosServicio < 1) {
      avisos.push('Trabajó menos de un año: no tiene derecho a indemnización por años de servicio (art. 163).');
    } else {
      aniosIndemnizados = Math.min(aniosServicio + (fraccion ? 1 : 0), TOPE_ANIOS_INDEMNIZACION);
      if (aniosServicio + (fraccion ? 1 : 0) > TOPE_ANIOS_INDEMNIZACION) {
        avisos.push('Se pagan 11 años como máximo, salvo que el contrato o un convenio colectivo diga otra cosa.');
      }
    }
  }
  const tope = Math.round(TOPE_BASE_INDEMNIZACION_UF * e.uf);
  const baseIndemnizacion = Math.min(e.remuneracion, tope);
  if (causal?.indemniza && e.remuneracion > tope) avisos.push('La remuneración pasa de 90 UF: la indemnización se calcula con el tope.');
  const indemnizacionAnios = baseIndemnizacion * aniosIndemnizados;
  const avisoPrevio = causal?.indemniza && !e.avisoPrevioDado ? baseIndemnizacion : 0;
  const diasFeriadoCorridos = feriadoEnDiasCorridos(e.fechaTermino, e.diasFeriado);
  const feriado = Math.round((e.remuneracion / 30) * diasFeriadoCorridos);
  const faltan = e.diasFeriado > 0 ? aniosSinFeriados(e.fechaTermino, sumarDias(e.fechaTermino, Math.ceil(e.diasFeriado * 2) + 14)) : [];
  if (faltan.length) avisos.push(`Faltan los feriados de ${faltan.join(', ')}: el feriado en días corridos puede quedar corto.`);

  const haberes: Linea[] = [];
  if (indemnizacionAnios > 0) {
    haberes.push({ concepto: `Indemnización por años de servicio (${aniosIndemnizados} ${aniosIndemnizados === 1 ? 'año' : 'años'}, art. 163)`, monto: indemnizacionAnios });
  }
  if (avisoPrevio > 0) haberes.push({ concepto: 'Indemnización sustitutiva del aviso previo (art. 162)', monto: avisoPrevio });
  if (feriado > 0) {
    haberes.push({ concepto: `Feriado pendiente y proporcional (${String(diasFeriadoCorridos).replace('.', ',')} días corridos, art. 73)`, monto: feriado });
  }
  for (const h of e.otrosHaberes.filter((h) => h.monto > 0)) haberes.push({ concepto: h.nombre, monto: h.monto });
  const descuentos: Linea[] = e.descuentos.filter((d) => d.monto > 0).map((d) => ({ concepto: d.nombre, monto: d.monto }));
  const totalHaberes = sumar(haberes);
  const totalDescuentos = sumar(descuentos);
  const total = totalHaberes - totalDescuentos;
  if (total < 0) avisos.push('Los descuentos superan los haberes del finiquito.');
  return {
    aniosServicio,
    aniosIndemnizados,
    baseIndemnizacion,
    indemnizacionAnios,
    avisoPrevio,
    diasFeriadoCorridos,
    feriado,
    haberes,
    descuentos,
    totalHaberes,
    totalDescuentos,
    total,
    avisos,
  };
}
