import { z } from 'zod';
import { validarRut } from './rut.ts';
import { esFechaIso, sumarDias } from './formato.ts';

/** Reglas de recursos humanos: ficha del trabajador, contratos y vacaciones (Código del Trabajo de Chile). */

const opcional = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .optional()
    .nullable()
    .transform((v) => (v ? v : null));

const fecha = (mensaje: string) => z.string().refine(esFechaIso, mensaje);
const fechaOpcional = z
  .string()
  .optional()
  .nullable()
  .transform((v) => (v ? v : null))
  .refine((v) => v === null || esFechaIso(v), 'La fecha no es válida');

// ─── Ficha ───────────────────────────────────────────────────────────────────

export const ESTADOS_TRABAJADOR = ['activo', 'desvinculado'] as const;
export type EstadoTrabajador = (typeof ESTADOS_TRABAJADOR)[number];

export const SEXOS = ['F', 'M'] as const;
export const NOMBRE_SEXO: Record<(typeof SEXOS)[number], string> = { F: 'Femenino', M: 'Masculino' };

export const AFPS = ['capital', 'cuprum', 'habitat', 'modelo', 'planvital', 'provida', 'uno'] as const;
export type Afp = (typeof AFPS)[number];
export const NOMBRE_AFP: Record<Afp, string> = {
  capital: 'Capital',
  cuprum: 'Cuprum',
  habitat: 'Habitat',
  modelo: 'Modelo',
  planvital: 'PlanVital',
  provida: 'ProVida',
  uno: 'Uno',
};

export const SISTEMAS_SALUD = ['fonasa', 'isapre'] as const;
export type SistemaSalud = (typeof SISTEMAS_SALUD)[number];
export const NOMBRE_SALUD: Record<SistemaSalud, string> = { fonasa: 'Fonasa', isapre: 'Isapre' };

export const TIPOS_CUENTA_BANCO = ['corriente', 'vista', 'ahorro'] as const;
export type TipoCuentaBanco = (typeof TIPOS_CUENTA_BANCO)[number];
export const NOMBRE_TIPO_CUENTA_BANCO: Record<TipoCuentaBanco, string> = {
  corriente: 'Cuenta corriente',
  vista: 'Cuenta vista o RUT',
  ahorro: 'Cuenta de ahorro',
};

export const trabajadorSchema = z
  .object({
    rut: z.string().trim().refine(validarRut, 'El RUT no es válido'),
    nombres: z.string().trim().min(1, 'Faltan los nombres').max(120),
    apellidoPaterno: z.string().trim().min(1, 'Falta el apellido paterno').max(80),
    apellidoMaterno: opcional(80),
    fechaNacimiento: fechaOpcional,
    sexo: z.enum(SEXOS).optional().nullable().transform((v) => v ?? null),
    nacionalidad: opcional(60).transform((v) => v ?? 'Chilena'),
    estadoCivil: opcional(30),
    direccion: opcional(200),
    comuna: opcional(100),
    ciudad: opcional(100),
    telefono: opcional(30),
    email: opcional(200)
      .transform((v) => (v ? v.toLowerCase() : null))
      .refine((v) => v === null || z.string().email().safeParse(v).success, 'El email no es válido'),
    cargo: opcional(120),
    area: opcional(120),
    fechaIngreso: fecha('Falta la fecha de ingreso'),
    afp: z.enum(AFPS).optional().nullable().transform((v) => v ?? null),
    salud: z.enum(SISTEMAS_SALUD).default('fonasa'),
    isapre: opcional(80),
    banco: opcional(80),
    tipoCuentaBanco: z.enum(TIPOS_CUENTA_BANCO).optional().nullable().transform((v) => v ?? null),
    numeroCuentaBanco: opcional(30),
    contactoEmergencia: opcional(120),
    telefonoEmergencia: opcional(30),
    cargasFamiliares: z.number().int('Van cargas enteras').min(0).max(20).default(0),
    planIsapreUf: z.number().positive('El plan debe ser mayor que cero').max(100, 'Revisa el valor del plan').nullable().optional().transform((v) => v ?? null),
  })
  .refine((t) => t.salud !== 'isapre' || t.isapre, { message: 'Indica la isapre', path: ['isapre'] })
  .refine((t) => !t.fechaNacimiento || t.fechaNacimiento < t.fechaIngreso, {
    message: 'La fecha de nacimiento debe ser anterior al ingreso',
    path: ['fechaNacimiento'],
  });
export type TrabajadorNuevo = z.infer<typeof trabajadorSchema>;

/**
 * Causales de término del Código del Trabajo, con el código que pide el Libro de Remuneraciones
 * Electrónico (columna 1104) y si dan derecho a indemnización por años de servicio y aviso previo.
 */
export const CAUSALES_TERMINO = [
  { codigo: 3, articulo: 'Art. 159 N° 1', nombre: 'Mutuo acuerdo de las partes', indemniza: false },
  { codigo: 4, articulo: 'Art. 159 N° 2', nombre: 'Renuncia del trabajador', indemniza: false },
  { codigo: 5, articulo: 'Art. 159 N° 3', nombre: 'Muerte del trabajador', indemniza: false },
  { codigo: 6, articulo: 'Art. 159 N° 4', nombre: 'Vencimiento del plazo convenido', indemniza: false },
  { codigo: 7, articulo: 'Art. 159 N° 5', nombre: 'Conclusión del trabajo o servicio', indemniza: false },
  { codigo: 8, articulo: 'Art. 159 N° 6', nombre: 'Caso fortuito o fuerza mayor', indemniza: false },
  { codigo: 24, articulo: 'Art. 160 N° 1 a)', nombre: 'Falta de probidad', indemniza: false },
  { codigo: 25, articulo: 'Art. 160 N° 1 b)', nombre: 'Conductas de acoso sexual', indemniza: false },
  { codigo: 26, articulo: 'Art. 160 N° 1 c)', nombre: 'Vías de hecho', indemniza: false },
  { codigo: 27, articulo: 'Art. 160 N° 1 d)', nombre: 'Injurias', indemniza: false },
  { codigo: 28, articulo: 'Art. 160 N° 1 e)', nombre: 'Conducta inmoral', indemniza: false },
  { codigo: 29, articulo: 'Art. 160 N° 1 f)', nombre: 'Conductas de acoso laboral', indemniza: false },
  { codigo: 11, articulo: 'Art. 160 N° 2', nombre: 'Negociaciones prohibidas por escrito', indemniza: false },
  { codigo: 12, articulo: 'Art. 160 N° 3', nombre: 'No concurrencia a las labores', indemniza: false },
  { codigo: 13, articulo: 'Art. 160 N° 4', nombre: 'Abandono del trabajo', indemniza: false },
  { codigo: 14, articulo: 'Art. 160 N° 5', nombre: 'Actos, omisiones o imprudencias temerarias', indemniza: false },
  { codigo: 15, articulo: 'Art. 160 N° 6', nombre: 'Perjuicio material causado intencionalmente', indemniza: false },
  { codigo: 16, articulo: 'Art. 160 N° 7', nombre: 'Incumplimiento grave de las obligaciones', indemniza: false },
  { codigo: 18, articulo: 'Art. 161 inciso 1°', nombre: 'Necesidades de la empresa', indemniza: true },
  { codigo: 19, articulo: 'Art. 161 inciso 2°', nombre: 'Desahucio escrito del empleador', indemniza: true },
  { codigo: 20, articulo: 'Art. 163 bis', nombre: 'Procedimiento concursal de liquidación', indemniza: true },
] as const;
export type CausalTermino = (typeof CAUSALES_TERMINO)[number];
export const CODIGOS_CAUSAL = CAUSALES_TERMINO.map((c) => c.codigo) as number[];

export function causalTermino(codigo: number | null | undefined): CausalTermino | null {
  return CAUSALES_TERMINO.find((c) => c.codigo === codigo) ?? null;
}

export const desvinculacionSchema = z.object({
  fechaTermino: fecha('Falta la fecha de término'),
  causalTermino: z
    .number()
    .int()
    .refine((c) => CODIGOS_CAUSAL.includes(c), 'Elige la causal de término')
    .optional()
    .nullable()
    .transform((v) => v ?? null),
  motivoTermino: z.string().trim().min(1, 'Indica la causal o el motivo').max(200),
});

export function nombreCompleto(t: { nombres: string; apellidoPaterno: string; apellidoMaterno?: string | null }): string {
  return [t.nombres, t.apellidoPaterno, t.apellidoMaterno].filter(Boolean).join(' ');
}

// ─── Contratos ───────────────────────────────────────────────────────────────

export const TIPOS_CONTRATO = ['indefinido', 'plazo_fijo', 'obra_faena'] as const;
export type TipoContrato = (typeof TIPOS_CONTRATO)[number];
export const NOMBRE_TIPO_CONTRATO: Record<TipoContrato, string> = {
  indefinido: 'Indefinido',
  plazo_fijo: 'Plazo fijo',
  obra_faena: 'Por obra o faena',
};

export const ESTADOS_CONTRATO = ['borrador', 'vigente', 'terminado'] as const;
export type EstadoContrato = (typeof ESTADOS_CONTRATO)[number];
export const NOMBRE_ESTADO_CONTRATO: Record<EstadoContrato, string> = {
  borrador: 'Borrador',
  vigente: 'Vigente',
  terminado: 'Terminado',
};

export const GRATIFICACIONES = ['art50', 'art47', 'sin'] as const;
export type Gratificacion = (typeof GRATIFICACIONES)[number];
export const NOMBRE_GRATIFICACION: Record<Gratificacion, string> = {
  art50: 'Mensual, 25% del sueldo con tope de 4,75 ingresos mínimos al año (art. 50)',
  art47: 'Anual, 30% de la utilidad líquida repartida (art. 47)',
  sin: 'No corresponde (por ejemplo, empresa sin fines de lucro)',
};

/**
 * Jornada ordinaria máxima semanal según la Ley 21.561 ("40 horas"): 44 desde el 26-04-2024,
 * 42 desde el 26-04-2026 y 40 desde el 26-04-2028.
 */
export function jornadaMaxima(fecha: string): number {
  if (fecha < '2024-04-26') return 45;
  if (fecha < '2026-04-26') return 44;
  if (fecha < '2028-04-26') return 42;
  return 40;
}

/** Jornada parcial: hasta 30 horas semanales (art. 40 bis). */
export const JORNADA_PARCIAL = 30;

const montoOpcional = z.number().int('Va en pesos, sin decimales').min(0).max(100_000_000).default(0);

export const contratoSchema = z
  .object({
    tipo: z.enum(TIPOS_CONTRATO),
    fechaInicio: fecha('Falta la fecha de inicio'),
    fechaTermino: fechaOpcional,
    cargo: z.string().trim().min(1, 'Falta el cargo').max(120),
    funciones: z.string().trim().min(1, 'Describe las funciones').max(2000),
    lugarTrabajo: z.string().trim().min(1, 'Falta el lugar de trabajo').max(200),
    jornadaHoras: z.number().positive('La jornada debe ser mayor que cero').max(45),
    distribucionJornada: z.string().trim().min(1, 'Indica los días y horarios').max(300),
    sueldoBase: z.number().int('Va en pesos, sin decimales').positive('Falta el sueldo base').max(100_000_000),
    gratificacion: z.enum(GRATIFICACIONES).default('art50'),
    colacion: montoOpcional,
    movilizacion: montoOpcional,
    otrasClausulas: opcional(4000),
  })
  .superRefine((c, ctx) => {
    if (c.tipo !== 'indefinido' && !c.fechaTermino) {
      ctx.addIssue({ code: 'custom', message: 'Un contrato a plazo o por obra necesita fecha de término', path: ['fechaTermino'] });
    }
    if (c.fechaTermino && c.fechaTermino <= c.fechaInicio) {
      ctx.addIssue({ code: 'custom', message: 'El término debe ser posterior al inicio', path: ['fechaTermino'] });
    }
    // Plazo fijo: hasta 1 año, o 2 para gerentes y profesionales o técnicos titulados (art. 159 N° 4).
    if (c.tipo === 'plazo_fijo' && c.fechaTermino && c.fechaTermino > sumarAnios(c.fechaInicio, 2)) {
      ctx.addIssue({ code: 'custom', message: 'Un plazo fijo no puede pasar de 2 años', path: ['fechaTermino'] });
    }
    const maxima = jornadaMaxima(c.fechaInicio);
    if (c.jornadaHoras > maxima) {
      ctx.addIssue({ code: 'custom', message: `La jornada máxima legal a esa fecha es de ${maxima} horas semanales`, path: ['jornadaHoras'] });
    }
  });
export type ContratoNuevo = z.infer<typeof contratoSchema>;

/** Avisos que no impiden guardar el contrato, pero conviene revisar. */
export function avisosContrato(c: ContratoNuevo): string[] {
  const avisos: string[] = [];
  if (c.tipo === 'plazo_fijo' && c.fechaTermino && c.fechaTermino > sumarAnios(c.fechaInicio, 1)) {
    avisos.push('Pasa de 1 año: solo se permite hasta 2 años con gerentes o con profesionales o técnicos titulados.');
  }
  if (c.jornadaHoras <= JORNADA_PARCIAL) avisos.push('Es jornada parcial (30 horas o menos): el sueldo puede ser proporcional al ingreso mínimo.');
  return avisos;
}

export function sumarAnios(dia: string, anios: number): string {
  const [a, m, d] = dia.split('-').map(Number) as [number, number, number];
  const fin = new Date(Date.UTC(a + anios, m - 1, d));
  // 29 de febrero en un año no bisiesto pasa al 1 de marzo; se usa el 28.
  if (fin.getUTCMonth() !== m - 1) fin.setUTCDate(0);
  return fin.toISOString().slice(0, 10);
}

// ─── Vacaciones ──────────────────────────────────────────────────────────────

export const ESTADOS_VACACION = ['solicitada', 'aprobada', 'rechazada', 'anulada'] as const;
export type EstadoVacacion = (typeof ESTADOS_VACACION)[number];
export const NOMBRE_ESTADO_VACACION: Record<EstadoVacacion, string> = {
  solicitada: 'Solicitada',
  aprobada: 'Aprobada',
  rechazada: 'Rechazada',
  anulada: 'Anulada',
};

/**
 * Feriados nacionales (sin los regionales). Hay que agregar cada año nuevo cuando se publica:
 * fuera de estos años, las vacaciones solo descuentan sábados y domingos.
 */
export const FERIADOS: Record<number, string[]> = {
  2026: [
    '2026-01-01', '2026-04-03', '2026-04-04', '2026-05-01', '2026-05-21', '2026-06-21', '2026-06-29', '2026-07-16',
    '2026-08-15', '2026-09-18', '2026-09-19', '2026-10-12', '2026-10-31', '2026-11-01', '2026-12-08', '2026-12-25',
  ],
  2027: [
    '2027-01-01', '2027-03-26', '2027-03-27', '2027-05-01', '2027-05-21', '2027-06-21', '2027-06-28', '2027-07-16',
    '2027-08-15', '2027-09-17', '2027-09-18', '2027-09-19', '2027-10-11', '2027-10-31', '2027-11-01', '2027-12-08',
    '2027-12-25',
  ],
};
const CONJUNTO_FERIADOS = new Set(Object.values(FERIADOS).flat());

export function esFeriado(dia: string): boolean {
  return CONJUNTO_FERIADOS.has(dia);
}

/** Años del rango que no están en la lista de feriados. */
export function aniosSinFeriados(desde: string, hasta: string): number[] {
  const faltan: number[] = [];
  for (let a = Number(desde.slice(0, 4)); a <= Number(hasta.slice(0, 4)); a++) if (!FERIADOS[a]) faltan.push(a);
  return faltan;
}

/** Días hábiles de vacaciones entre dos fechas, ambas incluidas: el sábado es siempre inhábil (art. 69). */
export function diasHabilesVacaciones(desde: string, hasta: string): number {
  if (hasta < desde) return 0;
  let dias = 0;
  for (let d = desde; d <= hasta; d = sumarDias(d, 1)) {
    const dow = new Date(`${d}T12:00:00Z`).getUTCDay();
    if (dow !== 0 && dow !== 6 && !esFeriado(d)) dias++;
  }
  return dias;
}

/** Meses completos entre el ingreso y una fecha. */
export function mesesCompletos(ingreso: string, hasta: string): number {
  if (hasta < ingreso) return 0;
  const [a1, m1, d1] = ingreso.split('-').map(Number) as [number, number, number];
  const [a2, m2, d2] = hasta.split('-').map(Number) as [number, number, number];
  let meses = (a2 - a1) * 12 + (m2 - m1);
  // El mes se completa el día anterior al mismo día del mes siguiente (ingreso 15-01 completa el 14-02).
  if (d2 + 1 < d1) meses--;
  return Math.max(meses, 0);
}

/**
 * Feriado legal devengado: 15 días hábiles por año, o 1,25 por mes completo de servicio (art. 67).
 * No incluye el feriado progresivo (un día más por cada 3 años sobre 10 años trabajados), que se
 * agrega a mano cuando el trabajador acredita los años con otros empleadores.
 */
export function diasDevengados(ingreso: string, hasta: string): number {
  return mesesCompletos(ingreso, hasta) * 1.25;
}

export const vacacionSchema = z
  .object({
    desde: fecha('Falta el primer día'),
    hasta: fecha('Falta el último día'),
    comentario: opcional(500),
  })
  .refine((v) => v.hasta >= v.desde, { message: 'El último día no puede ser anterior al primero', path: ['hasta'] })
  .refine((v) => diasHabilesVacaciones(v.desde, v.hasta) > 0, {
    message: 'El rango no tiene días hábiles',
    path: ['hasta'],
  })
  .refine((v) => v.hasta <= sumarAnios(v.desde, 1), { message: 'Un período de vacaciones no puede pasar de un año', path: ['hasta'] });
export type VacacionNueva = z.infer<typeof vacacionSchema>;

export const resolucionVacacionSchema = z.object({
  aprobar: z.boolean(),
  motivo: opcional(300),
});

// ─── Documentos del trabajador ───────────────────────────────────────────────

export const CATEGORIAS_DOCUMENTO_TRABAJADOR = [
  'contrato',
  'anexo',
  'liquidacion',
  'certificado',
  'licencia',
  'vacaciones',
  'finiquito',
  'personal',
  'otro',
] as const;
export type CategoriaDocumentoTrabajador = (typeof CATEGORIAS_DOCUMENTO_TRABAJADOR)[number];
export const NOMBRE_CATEGORIA_TRABAJADOR: Record<CategoriaDocumentoTrabajador, string> = {
  contrato: 'Contrato',
  anexo: 'Anexo de contrato',
  liquidacion: 'Liquidación de sueldo',
  certificado: 'Certificado',
  licencia: 'Licencia médica',
  vacaciones: 'Comprobante de vacaciones',
  finiquito: 'Finiquito',
  personal: 'Documento personal (cédula, títulos, AFP, salud)',
  otro: 'Otro',
};

// ─── Acceso al portal y ajustes ──────────────────────────────────────────────

export const accesoPortalSchema = z.object({
  email: z
    .string()
    .trim()
    .toLowerCase()
    .email('El email no es válido')
    .max(200),
});

export const ajusteVacacionesSchema = z.object({
  dias: z
    .number()
    .min(-365, 'El ajuste es demasiado grande')
    .max(365, 'El ajuste es demasiado grande')
    .refine((v) => Number.isInteger(v * 4), 'Usa días enteros o cuartos de día (0,25)'),
  nota: opcional(200),
});

/** Lee un valor de Excel o de un formulario y lo pasa al código de AFP ("Pro Vida" → provida). */
export function afpDesdeTexto(texto: string): Afp | null | undefined {
  const limpio = texto
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/^afp\s+/, '')
    .replace(/[^a-z]/g, '');
  if (!limpio) return null;
  return AFPS.find((a) => a === limpio);
}
