import type { Contrato, Trabajador } from './rrhh.ts';
import type { Liquidacion } from './remuneraciones.ts';
import { formatearRut } from '../../shared/rut.ts';
import { causalTermino, JORNADA_PARCIAL, nombreCompleto, type Afp } from '../../shared/rrhh.ts';
import type { Parametros } from '../../shared/remuneraciones.ts';

/**
 * Archivos para declarar las remuneraciones del mes:
 * - Previred, formato de largo fijo por posición (versión de julio de 2025, con la reforma de pensiones).
 * - Libro de Remuneraciones Electrónico (LRE) de la Dirección del Trabajo, en CSV separado por ";".
 *
 * Los dos se arman solo con liquidaciones emitidas. Lo que la empresa no lleva (APV, licencias,
 * trabajo pesado, IPS, sindicatos) va en cero o en blanco, como piden los formatos.
 */

export interface FilaPrevisional {
  t: Trabajador;
  c: Contrato;
  l: Liquidacion;
}

export interface Archivo {
  contenido: string;
  errores: string[];
}

// ─── Códigos ─────────────────────────────────────────────────────────────────

const AFP_PREVIRED: Record<Afp, string> = { capital: '33', cuprum: '03', habitat: '05', modelo: '34', planvital: '29', provida: '08', uno: '35' };
const AFP_LRE: Record<Afp, number> = { capital: 31, cuprum: 13, habitat: 14, modelo: 103, planvital: 11, provida: 6, uno: 19 };

/** Isapres: cómo se reconocen en la ficha (texto libre), con su código en Previred y en el LRE. */
const ISAPRES: { claves: string[]; nombre: string; previred: string; lre: number | null }[] = [
  { claves: ['banmedica'], nombre: 'Banmédica', previred: '01', lre: 3 },
  { claves: ['consalud'], nombre: 'Consalud', previred: '02', lre: 9 },
  { claves: ['vidatres'], nombre: 'Vida Tres', previred: '03', lre: 12 },
  { claves: ['colmena'], nombre: 'Colmena', previred: '04', lre: 4 },
  { claves: ['cruzblanca'], nombre: 'Cruz Blanca', previred: '05', lre: 1 },
  { claves: ['nuevamasvida', 'masvida'], nombre: 'Nueva Masvida', previred: '10', lre: 43 },
  { claves: ['isalud'], nombre: 'Isalud', previred: '11', lre: null },
  { claves: ['fundacion'], nombre: 'Fundación', previred: '12', lre: 40 },
  { claves: ['cruzdelnorte'], nombre: 'Cruz del Norte', previred: '25', lre: 38 },
  { claves: ['esencial'], nombre: 'Esencial', previred: '28', lre: 44 },
];

const sinAcentos = (texto: string) => texto.normalize('NFD').replace(/[̀-ͯ]/g, '');

export function isapreDesdeTexto(texto: string | null) {
  const limpio = sinAcentos(texto ?? '').toLowerCase().replace(/^isapre\s+/, '').replace(/[^a-z]/g, '');
  if (!limpio) return null;
  return ISAPRES.find((i) => i.claves.some((k) => limpio.includes(k))) ?? null;
}

/** Tramo de asignación familiar (A, B, C) según la renta, o D sin derecho. */
function tramoAsignacion(f: FilaPrevisional): 'A' | 'B' | 'C' | 'D' {
  const tramos = f.l.parametros.asignacionFamiliar;
  const i = tramos.findIndex((tr) => tr.hasta === null || f.l.totalImponible <= tr.hasta);
  if (i < 0 || i > 2 || (tramos[i]?.monto ?? 0) === 0) return 'D';
  return (['A', 'B', 'C'] as const)[i]!;
}

function enMes(dia: string | null, periodo: string): boolean {
  return !!dia && dia.startsWith(periodo);
}

const ddmmaaaa = (dia: string) => `${dia.slice(8, 10)}/${dia.slice(5, 7)}/${dia.slice(0, 4)}`;

function partesRut(rut: string): [string, string] {
  const limpio = rut.replace(/[^0-9kK]/g, '').toUpperCase();
  return [limpio.slice(0, -1), limpio.slice(-1)];
}

/** Revisa lo que los dos formatos necesitan de la ficha y del contrato. */
function erroresComunes(f: FilaPrevisional): string[] {
  const quien = nombreCompleto(f.t);
  const errores: string[] = [];
  if (f.t.salud === 'isapre' && !isapreDesdeTexto(f.t.isapre)) {
    errores.push(`${quien}: no reconozco la isapre "${f.t.isapre ?? ''}". Escríbela como Banmédica, Consalud, Colmena, Cruz Blanca, Vida Tres, Nueva Masvida, Esencial, Fundación, Cruz del Norte o Isalud.`);
  }
  return errores;
}

// ─── Previred ────────────────────────────────────────────────────────────────

type Tipo = '9' | 'X';
/** Los 105 campos del formato de largo fijo: [largo, tipo]. Las posiciones salen de sumar los largos. */
const CAMPOS_PREVIRED: [number, Tipo][] = [
  [11, '9'], [1, 'X'], [30, 'X'], [30, 'X'], [30, 'X'], [1, 'X'], [1, '9'], [2, '9'], [6, '9'], [6, '9'], // 1-10
  [3, 'X'], [1, '9'], [2, '9'], [2, 'X'], [2, '9'], [10, 'X'], [10, 'X'], [1, 'X'], [2, '9'], [1, '9'], // 11-20
  [1, '9'], [6, '9'], [6, '9'], [6, '9'], [1, 'X'], [2, '9'], [8, '9'], [8, '9'], [8, '9'], [8, '9'], // 21-30
  [8, '9'], [5, '9'], [9, '9'], [2, '9'], [10, 'X'], [10, 'X'], [40, 'X'], [5, '9'], [6, '9'], [3, '9'], // 31-40
  [20, 'X'], [1, '9'], [8, '9'], [8, '9'], [3, '9'], [20, 'X'], [1, '9'], [8, '9'], [8, '9'], [11, '9'], // 41-50
  [1, 'X'], [30, 'X'], [30, 'X'], [30, 'X'], [2, '9'], [10, 'X'], [10, 'X'], [2, '9'], [8, '9'], [8, '9'], // 51-60
  [2, '9'], [4, '9'], [5, '9'], [8, '9'], [8, '9'], [8, '9'], [4, '9'], [5, '9'], [8, '9'], [8, '9'], // 61-70
  [8, '9'], [8, '9'], [8, '9'], [8, '9'], [2, '9'], [16, 'X'], [8, '9'], [1, '9'], [8, '9'], [8, '9'], // 71-80
  [8, '9'], [8, '9'], [2, '9'], [8, '9'], [8, '9'], [8, '9'], [8, '9'], [8, '9'], [8, '9'], [8, '9'], // 81-90
  [8, '9'], [8, '9'], [8, '9'], [8, '9'], [20, 'X'], [2, '9'], [8, '9'], [8, '9'], [3, '9'], [8, '9'], // 91-100
  [8, '9'], [8, '9'], [11, '9'], [1, 'X'], [20, 'X'], // 101-105
];
export const LARGO_PREVIRED = CAMPOS_PREVIRED.reduce((s, [largo]) => s + largo, 0);

/** Texto para Previred: mayúsculas, sin tildes (la Ñ se mantiene) y sin signos. */
function textoPrevired(texto: string): string {
  return texto
    .toUpperCase()
    .replace(/Ñ/g, '\u0000')
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/\u0000/g, 'Ñ')
    .replace(/[^A-ZÑ0-9 ]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function campo(valor: string | number | null, [largo, tipo]: [number, Tipo], n: number): string {
  if (tipo === '9') {
    const texto = valor === null ? '' : String(valor);
    if (texto.length > largo) throw new Error(`Previred, campo ${n}: "${texto}" no cabe en ${largo} posiciones`);
    return texto.padStart(largo, '0');
  }
  return (valor === null ? '' : String(valor)).slice(0, largo).padEnd(largo, ' ');
}

function lineaPrevired(f: FilaPrevisional, periodo: string, p: Parametros): string {
  const { t, c, l } = f;
  const m = l.calculo.montos;
  const [rut, dv] = partesRut(t.rut);
  const enAfp = !!t.afp;
  const fonasa = t.salud === 'fonasa';
  const isapre = fonasa ? null : isapreDesdeTexto(t.isapre);
  const ccaf = p.ccaf ?? 0;
  const organismo = p.organismoLey16744 ?? 0;
  const base = l.calculo.baseAfp;
  const asignacion = l.asignacionFamiliar;

  // Movimiento de personal: contratación o retiro dentro del mes.
  let movimiento = 0;
  let fechaDesde: string | null = null;
  let fechaHasta: string | null = null;
  if (enMes(c.fechaInicio, periodo)) {
    movimiento = c.tipo === 'indefinido' ? 1 : 7;
    fechaDesde = ddmmaaaa(c.fechaInicio);
  } else if (enMes(t.fechaTermino, periodo)) {
    movimiento = 2;
    fechaHasta = ddmmaaaa(t.fechaTermino!);
  }

  const [mesP, anioP] = [periodo.slice(5, 7), periodo.slice(0, 4)];
  const valores: (string | number | null)[] = [
    rut, dv, textoPrevired(t.apellidoPaterno), textoPrevired(t.apellidoMaterno ?? ''), textoPrevired(t.nombres), // 1-5
    t.sexo ?? 'M', /^chilen/i.test(t.nacionalidad) ? 0 : 1, '01', `${mesP}${anioP}`, 0, // 6-10
    enAfp ? 'AFP' : 'SIP', 0, l.diasTrabajados, '00', String(movimiento).padStart(2, '0'), // 11-15
    fechaDesde, fechaHasta, tramoAsignacion(f), t.cargasFamiliares, 0, // 16-20
    0, asignacion, 0, 0, 'N', // 21-25
    enAfp ? AFP_PREVIRED[t.afp!] : '00', enAfp ? base : 0, m.afp, m.sis, 0, // 26-30
    0, '00,00', 0, 0, null, null, null, '00,00', 0, 0, // 31-40
    null, 0, 0, 0, 0, null, 0, 0, 0, 0, // 41-50
    null, null, null, null, 0, null, null, 0, 0, 0, // 51-60
    0, 0, '00,00', // 61-63
    fonasa || organismo === 0 ? base : 0, // 64 renta imponible IPS / ISL / Fonasa
    0, 0, 0, '00,00', 0, // 65-69
    fonasa ? (ccaf ? Math.round((base * 1.8) / 100) : m.salud) : 0, // 70 Fonasa (con caja: 1,8 % Fonasa y 5,2 % caja)
    organismo === 0 ? m.mutual : 0, // 71 ISL
    0, // 72
    ccaf ? 0 : asignacion, // 73 asignación familiar que se rebaja en el IPS (sin caja)
    0, // 74
    fonasa ? '07' : isapre?.previred ?? '00', // 75
    null, // 76 FUN
    fonasa ? 0 : base, // 77
    1, // 78 plan en pesos
    fonasa ? 0 : m.salud + m.adicionalIsapre, // 79 cotización pactada
    fonasa ? 0 : m.salud, // 80
    fonasa ? 0 : m.adicionalIsapre, // 81
    0, // 82 GES
    String(ccaf).padStart(2, '0'), // 83
    ccaf ? base : 0, // 84
    0, 0, 0, 0, 0, // 85-89
    ccaf && fonasa ? m.salud - Math.round((base * 1.8) / 100) : 0, // 90
    ccaf ? asignacion : 0, // 91
    0, // 92 RIMA
    c.jornadaHoras > JORNADA_PARCIAL ? 1 : 2, // 93 tipo de jornada
    m.expectativaVida, // 94
    m.rentabilidadProtegida > 0 ? String(m.rentabilidadProtegida) : null, // 95 (alfanumérico)
    String(organismo).padStart(2, '0'), // 96
    organismo ? base : 0, // 97
    organismo ? m.mutual : 0, // 98
    0, // 99 sucursal mutual
    l.calculo.baseAfc, m.afcTrabajador, m.afcEmpleador, // 100-102
    0, null, null, // 103-105
  ];
  if (valores.length !== CAMPOS_PREVIRED.length) throw new Error('Previred: la línea no tiene 105 campos');
  return valores.map((v, i) => campo(v, CAMPOS_PREVIRED[i]!, i + 1)).join('');
}

export function archivoPrevired(periodo: string, filas: FilaPrevisional[], p: Parametros): Archivo {
  const errores: string[] = [];
  for (const f of filas) {
    errores.push(...erroresComunes(f));
    if (!f.t.sexo) errores.push(`${nombreCompleto(f.t)}: falta el sexo en la ficha.`);
  }
  if (errores.length) return { contenido: '', errores };
  const lineas = filas.map((f) => lineaPrevired(f, periodo, p));
  return { contenido: lineas.join('\r\n') + '\r\n', errores };
}

// ─── Libro de Remuneraciones Electrónico ─────────────────────────────────────

/** Columnas del LRE que se informan, con su código. Las opcionales que la empresa no usa van vacías. */
const COLUMNAS_LRE: [codigo: number, nombre: string][] = [
  [1101, 'Rut trabajador'],
  [1102, 'Fecha inicio contrato'],
  [1103, 'Fecha de término de contrato'],
  [1104, 'Causal de término del contrato'],
  [1105, 'Región de prestación de los servicios'],
  [1106, 'Comuna de prestación de los servicios'],
  [1170, 'Tipo de impuesto a la renta'],
  [1146, 'Técnico extranjero exención de cotizaciones previsionales (ley 18.156)'],
  [1107, 'Código tipo de jornada'],
  [1108, 'Persona con discapacidad/pensionado por invalidez'],
  [1109, 'Pensionado por vejez'],
  [1141, 'AFP'],
  [1142, 'IPS (ExINP)'],
  [1143, 'FONASA / ISAPRE'],
  [1151, 'AFC'],
  [1110, 'CCAF'],
  [1152, 'Org. administrador ley 16.744'],
  [1111, 'Número cargas familiares legales autorizadas'],
  [1112, 'Número de cargas familiares maternales'],
  [1113, 'Número de cargas familiares invalidez'],
  [1114, 'Tramo asignación familiar'],
  [1115, 'Número días trabajados en el mes'],
  [1116, 'Número días de licencia médica en el mes'],
  [1117, 'Número días de vacaciones en el mes'],
  [1118, 'Subsidio trabajador joven'],
  [1154, 'Puesto trabajo pesado'],
  [1155, 'Ahorro previsional voluntario individual'],
  [1157, 'Ahorro previsional voluntario colectivo'],
  [1131, 'Indemnización a todo evento (Art. 164)'],
  [1132, 'Tasa indemnización a todo evento (Art. 164)'],
  [2101, 'Sueldo'],
  [2102, 'Sobresueldo'],
  [2106, 'Gratificación (mensual)'],
  [2113, 'Bonos u otras remuneraciones variables mensuales o superiores a un mes'],
  [2301, 'Colación total mensual (Art. 41)'],
  [2302, 'Movilización total mensual (Art. 41)'],
  [2311, 'Asignación familiar legal total mensual (Art. 41)'],
  [2306, 'Gastos por causa del trabajo (Art. 41)'],
  [3141, 'Cotización obligatoria previsional (AFP o IPS)'],
  [3143, 'Cotización obligatoria salud 7%'],
  [3144, 'Cotización voluntaria para salud'],
  [3151, 'Cotización AFC - trabajador'],
  [3161, 'Impuesto retenido por remuneraciones'],
  [3183, 'Otros descuentos autorizados y solicitados por el trabajador'],
  [3188, 'Descuentos por anticipos y préstamos'],
  [4151, 'Aporte AFC - empleador'],
  [4152, 'Aporte empleador seguro accidentes del trabajo y Ley SANNA (Ley 16.744)'],
  [4155, 'Aporte empleador seguro invalidez y sobrevivencia'],
  [5201, 'Total haberes'],
  [5210, 'Total haberes imponibles y tributables'],
  [5220, 'Total haberes imponibles no tributables'],
  [5230, 'Total haberes no imponibles y no tributables'],
  [5240, 'Total haberes no imponibles y tributables'],
  [5301, 'Total descuentos'],
  [5361, 'Total descuentos impuestos a las remuneraciones'],
  [5341, 'Total descuentos por cotizaciones del trabajador'],
  [5302, 'Total otros descuentos'],
  [5410, 'Total aportes empleador'],
  [5501, 'Total líquido'],
  [5564, 'Total indemnizaciones tributables'],
];

const ES_ANTICIPO = /anticipo|pr[eé]stamo/i;

function filaLre(f: FilaPrevisional, periodo: string, p: Parametros): (string | number)[] {
  const { t, c, l } = f;
  const m = l.calculo.montos;
  const comuna = p.comunaServicios!;
  const termino = enMes(t.fechaTermino, periodo) ? t.fechaTermino! : null;
  const anticipos = l.calculo.otrosDescuentos.filter((d) => ES_ANTICIPO.test(d.concepto)).reduce((s, d) => s + d.monto, 0);
  const otros = l.calculo.totalOtrosDescuentos - anticipos;
  const cotizaciones = m.afp + m.salud + m.adicionalIsapre + m.afcTrabajador;
  // Aportes con código en el LRE. Los de la reforma de pensiones (cuenta individual, expectativa de
  // vida, rentabilidad protegida) no tienen columna publicada por la DT y no se informan aquí.
  const aportes = m.afcEmpleador + m.mutual + m.sis;
  const valores: Record<number, string | number> = {
    1101: formatearRut(t.rut).replace(/\./g, ''),
    1102: ddmmaaaa(c.fechaInicio),
    1103: termino ? ddmmaaaa(termino) : c.fechaTermino ? ddmmaaaa(c.fechaTermino) : '',
    1104: termino ? (t.causalTermino ?? '') : '',
    1105: Math.floor(comuna / 1000),
    1106: comuna,
    1170: 1,
    1146: '',
    1107: c.jornadaHoras > JORNADA_PARCIAL ? 101 : 201,
    1108: 0,
    1109: 1,
    1141: t.afp ? AFP_LRE[t.afp] : 100,
    1142: 0,
    1143: t.salud === 'fonasa' ? 102 : (isapreDesdeTexto(t.isapre)?.lre ?? ''),
    1151: 1,
    1110: p.ccaf ?? 0,
    1152: p.organismoLey16744 ?? 0,
    1111: t.cargasFamiliares,
    1112: 0,
    1113: 0,
    1114: t.cargasFamiliares > 0 ? tramoAsignacion(f) : 'S',
    1115: l.diasTrabajados,
    1116: '',
    1117: '',
    1118: 0,
    1154: '',
    1155: 0,
    1157: 0,
    1131: 0,
    1132: '',
    2101: m.sueldo,
    2102: m.horasExtra,
    2106: m.gratificacion,
    2113: m.bonosImponibles,
    2301: m.colacion,
    2302: m.movilizacion,
    2311: l.asignacionFamiliar,
    2306: m.bonosNoImponibles,
    3141: m.afp,
    3143: m.salud,
    3144: m.adicionalIsapre,
    3151: m.afcTrabajador,
    3161: l.impuesto,
    3183: otros,
    3188: anticipos,
    4151: m.afcEmpleador,
    4152: m.mutual,
    4155: m.sis,
    5201: l.totalHaberes,
    5210: l.totalImponible,
    5220: 0,
    5230: l.calculo.totalNoImponible,
    5240: 0,
    5301: l.calculo.totalDescuentos,
    5361: l.impuesto,
    5341: cotizaciones,
    5302: l.calculo.totalOtrosDescuentos,
    5410: aportes,
    5501: l.liquido,
    5564: 0,
  };
  return COLUMNAS_LRE.map(([codigo]) => valores[codigo] ?? '');
}

export function archivoLre(periodo: string, filas: FilaPrevisional[], p: Parametros): Archivo {
  const errores: string[] = [];
  if (!p.comunaServicios) errores.push('Falta la comuna donde se prestan los servicios en los parámetros del mes (código de comuna de la DT, por ejemplo 13101 para Santiago).');
  for (const f of filas) {
    errores.push(...erroresComunes(f));
    if (f.t.salud === 'isapre' && isapreDesdeTexto(f.t.isapre) && isapreDesdeTexto(f.t.isapre)!.lre === null) {
      errores.push(`${nombreCompleto(f.t)}: la isapre ${isapreDesdeTexto(f.t.isapre)!.nombre} no tiene código en la tabla del LRE que tengo.`);
    }
    if (enMes(f.t.fechaTermino, periodo) && !causalTermino(f.t.causalTermino)) {
      errores.push(`${nombreCompleto(f.t)}: terminó este mes y falta la causal de término en la ficha.`);
    }
  }
  if (errores.length) return { contenido: '', errores };
  const encabezado = COLUMNAS_LRE.map(([codigo, nombre]) => `${nombre}(${codigo})`).join(';');
  const lineas = filas.map((f) => filaLre(f, periodo, p).join(';'));
  return { contenido: [encabezado, ...lineas].join('\r\n') + '\r\n', errores };
}
