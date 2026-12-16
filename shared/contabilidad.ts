import { z } from 'zod';
import { simplificar } from './celdas.ts';
import { fechaSchema } from './ventas.ts';

/** Clasificación de las cuentas del plan de cuentas. */
export const TIPOS_CUENTA = ['activo', 'pasivo', 'patrimonio', 'perdida', 'ganancia'] as const;
export type TipoCuenta = (typeof TIPOS_CUENTA)[number];

export const NOMBRE_TIPO_CUENTA: Record<TipoCuenta, string> = {
  activo: 'Activo',
  pasivo: 'Pasivo',
  patrimonio: 'Patrimonio',
  perdida: 'Resultado pérdida',
  ganancia: 'Resultado ganancia',
};

/** Las cuentas de resultado se cierran cada año; las de balance arrastran su saldo. */
export function esCuentaDeResultado(tipo: TipoCuenta): boolean {
  return tipo === 'perdida' || tipo === 'ganancia';
}

/** Interpreta el tipo como lo escribiría una persona en Excel ("Gasto", "Ingresos", "Pérdida"...). */
export function parsearTipoCuenta(valor: unknown): TipoCuenta | null {
  if (typeof valor !== 'string') return null;
  const t = simplificar(valor);
  if (['activo', 'activos'].includes(t)) return 'activo';
  if (['pasivo', 'pasivos'].includes(t)) return 'pasivo';
  if (['patrimonio', 'capital'].includes(t)) return 'patrimonio';
  if (['perdida', 'perdidas', 'resultado perdida', 'gasto', 'gastos', 'costo', 'costos'].includes(t)) return 'perdida';
  if (['ganancia', 'ganancias', 'resultado ganancia', 'ingreso', 'ingresos'].includes(t)) return 'ganancia';
  return null;
}

/** Código de cuenta: números separados por puntos o guiones, como 1.1.01 o 110101. */
export const codigoCuentaSchema = z
  .string()
  .trim()
  .min(1, 'Falta el código')
  .max(30, 'El código es muy largo')
  .regex(/^[0-9A-Za-z]+([.\-][0-9A-Za-z]+)*$/, 'El código solo lleva números o letras separados por puntos');

export const cuentaSchema = z.object({
  codigo: codigoCuentaSchema,
  nombre: z.string().trim().min(1, 'Falta el nombre').max(150),
  tipo: z.enum(TIPOS_CUENTA, { message: 'El tipo no es válido' }),
  imputable: z.boolean().default(true),
  activa: z.boolean().default(true),
});
export type CuentaNueva = z.infer<typeof cuentaSchema>;

/**
 * Nivel de una cuenta según su código: 1 = "1", 2 = "1.1", 3 = "1.1.01".
 * Sirve para mostrar el plan con sangría.
 */
export function nivelDeCodigo(codigo: string): number {
  return codigo.split(/[.\-]/).length;
}

/** Ordena códigos como los lee un contador: 1.1.2 antes que 1.1.10. */
export function compararCodigos(a: string, b: string): number {
  return a.localeCompare(b, 'es', { numeric: true });
}

/**
 * Plan de cuentas base para una pyme chilena. Es un punto de partida: la empresa
 * puede cambiarlo o reemplazarlo importando el suyo desde Excel.
 * Las cuentas de grupo (no imputables) ordenan el plan y no reciben movimientos.
 */
export const PLAN_BASE: CuentaNueva[] = (
  [
    ['1', 'ACTIVO', 'activo', false],
    ['1.1', 'Activo circulante', 'activo', false],
    ['1.1.01', 'Caja', 'activo', true],
    ['1.1.02', 'Banco', 'activo', true],
    ['1.1.03', 'Clientes', 'activo', true],
    ['1.1.04', 'Documentos por cobrar', 'activo', true],
    ['1.1.05', 'Mercaderías', 'activo', true],
    ['1.1.06', 'IVA crédito fiscal', 'activo', true],
    ['1.1.07', 'PPM por recuperar', 'activo', true],
    ['1.1.08', 'Anticipo a proveedores', 'activo', true],
    ['1.1.09', 'Anticipo de remuneraciones', 'activo', true],
    ['1.2', 'Activo fijo', 'activo', false],
    ['1.2.01', 'Muebles y útiles', 'activo', true],
    ['1.2.02', 'Equipos computacionales', 'activo', true],
    ['1.2.03', 'Vehículos', 'activo', true],
    ['1.2.04', 'Depreciación acumulada', 'activo', true],
    ['2', 'PASIVO', 'pasivo', false],
    ['2.1', 'Pasivo circulante', 'pasivo', false],
    ['2.1.01', 'Proveedores', 'pasivo', true],
    ['2.1.02', 'IVA débito fiscal', 'pasivo', true],
    ['2.1.03', 'Remuneraciones por pagar', 'pasivo', true],
    ['2.1.04', 'Leyes sociales por pagar', 'pasivo', true],
    ['2.1.05', 'Impuesto único por pagar', 'pasivo', true],
    ['2.1.06', 'Retención de honorarios', 'pasivo', true],
    ['2.1.07', 'PPM por pagar', 'pasivo', true],
    ['2.1.08', 'Préstamos bancarios', 'pasivo', true],
    ['3', 'PATRIMONIO', 'patrimonio', false],
    ['3.1.01', 'Capital', 'patrimonio', true],
    ['3.1.02', 'Resultados acumulados', 'patrimonio', true],
    ['3.1.03', 'Resultado del ejercicio', 'patrimonio', true],
    ['4', 'RESULTADO PÉRDIDA', 'perdida', false],
    ['4.1.01', 'Costo de ventas', 'perdida', true],
    ['4.1.02', 'Remuneraciones', 'perdida', true],
    ['4.1.03', 'Leyes sociales', 'perdida', true],
    ['4.1.04', 'Honorarios', 'perdida', true],
    ['4.1.05', 'Arriendos', 'perdida', true],
    ['4.1.06', 'Gastos básicos', 'perdida', true],
    ['4.1.07', 'Gastos generales', 'perdida', true],
    ['4.1.08', 'Depreciación del ejercicio', 'perdida', true],
    ['4.1.09', 'Gastos bancarios', 'perdida', true],
    ['5', 'RESULTADO GANANCIA', 'ganancia', false],
    ['5.1.01', 'Ventas', 'ganancia', true],
    ['5.1.02', 'Ingresos por servicios', 'ganancia', true],
    ['5.1.03', 'Otros ingresos', 'ganancia', true],
  ] as const
).map(([codigo, nombre, tipo, imputable]) => ({ codigo, nombre, tipo, imputable, activa: true }));

// ─── Asientos ────────────────────────────────────────────────────────────────

/**
 * De dónde viene un asiento: escrito a mano, importado desde Excel o generado al
 * centralizar ventas, compras, pagos y costo de ventas de un mes.
 */
export const ORIGENES_ASIENTO = ['manual', 'excel', 'centralizacion'] as const;
export type OrigenAsiento = (typeof ORIGENES_ASIENTO)[number];
export const NOMBRE_ORIGEN_ASIENTO: Record<OrigenAsiento, string> = {
  manual: 'Manual',
  excel: 'Excel',
  centralizacion: 'Centralización',
};

export const ESTADOS_ASIENTO = ['vigente', 'anulado'] as const;
export type EstadoAsiento = (typeof ESTADOS_ASIENTO)[number];

/** Tope por línea, para que las sumas no salgan de los enteros seguros. */
export const MONTO_MAXIMO_LINEA = 1_000_000_000_000;
export const LINEAS_MAXIMAS_ASIENTO = 500;

export interface LineaMonto {
  debe: number;
  haber: number;
}

export function totalesAsiento(lineas: LineaMonto[]): { debe: number; haber: number; diferencia: number } {
  let debe = 0;
  let haber = 0;
  for (const l of lineas) {
    debe += l.debe || 0;
    haber += l.haber || 0;
  }
  return { debe, haber, diferencia: debe - haber };
}

/**
 * Revisa que un asiento cuadre. Devuelve el primer problema en palabras, o null si está bien.
 * Reglas: al menos dos líneas; cada línea con monto en el debe o en el haber, no en ambos;
 * pesos enteros y no negativos; el debe suma lo mismo que el haber.
 */
export function problemaDelAsiento(lineas: LineaMonto[]): string | null {
  if (lineas.length < 2) return 'El asiento necesita al menos dos líneas';
  for (const [i, l] of lineas.entries()) {
    const n = i + 1;
    if (!Number.isSafeInteger(l.debe) || !Number.isSafeInteger(l.haber) || l.debe < 0 || l.haber < 0) {
      return `Línea ${n}: los montos van en pesos enteros y no negativos`;
    }
    if (l.debe > 0 && l.haber > 0) return `Línea ${n}: el monto va al debe o al haber, no a ambos`;
    if (l.debe === 0 && l.haber === 0) return `Línea ${n}: falta el monto`;
  }
  const { debe, haber } = totalesAsiento(lineas);
  if (debe !== haber) return `El asiento no cuadra: el debe suma ${debe} y el haber ${haber}`;
  return null;
}

const montoLinea = z
  .number({ message: 'El monto debe ser un número' })
  .int('Los montos van en pesos enteros')
  .min(0, 'Los montos no pueden ser negativos')
  .max(MONTO_MAXIMO_LINEA, 'El monto es demasiado grande');

export const lineaAsientoSchema = z.object({
  cuentaId: z.number({ message: 'Elige la cuenta de cada línea' }).int().positive('Elige la cuenta de cada línea'),
  debe: montoLinea.default(0),
  haber: montoLinea.default(0),
  detalle: z
    .string()
    .trim()
    .max(200)
    .optional()
    .nullable()
    .transform((v) => (v ? v : null)),
});
export type LineaAsiento = z.infer<typeof lineaAsientoSchema>;

export const asientoSchema = z
  .object({
    fecha: fechaSchema,
    glosa: z.string().trim().min(1, 'Falta la glosa del asiento').max(200),
    lineas: z.array(lineaAsientoSchema).max(LINEAS_MAXIMAS_ASIENTO, `Un asiento admite hasta ${LINEAS_MAXIMAS_ASIENTO} líneas`),
  })
  .superRefine((a, ctx) => {
    const problema = problemaDelAsiento(a.lineas);
    if (problema) ctx.addIssue({ code: 'custom', message: problema, path: ['lineas'] });
  });
export type AsientoNuevo = z.infer<typeof asientoSchema>;

export const anularAsientoSchema = z.object({
  motivo: z.string().trim().min(1, 'Escribe por qué se anula').max(200),
});

// ─── Centralización ──────────────────────────────────────────────────────────

/** Lo que se centraliza cada mes, con un asiento por cada uno. */
export const TIPOS_CENTRALIZACION = ['ventas', 'cobros', 'compras', 'pagos', 'costo_ventas', 'remuneraciones'] as const;
export type TipoCentralizacion = (typeof TIPOS_CENTRALIZACION)[number];
export const NOMBRE_CENTRALIZACION: Record<TipoCentralizacion, string> = {
  ventas: 'Ventas',
  cobros: 'Cobros a clientes',
  compras: 'Compras',
  pagos: 'Pagos a proveedores',
  costo_ventas: 'Costo de ventas',
  remuneraciones: 'Remuneraciones',
};

/** Mes contable "aaaa-mm". */
export const periodoSchema = z.string().regex(/^(19|20|21)\d{2}-(0[1-9]|1[0-2])$/, 'El mes no es válido');

export const MESES = [
  'enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio',
  'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre',
];

/** "2026-12" → "diciembre 2026" */
export function nombrePeriodo(periodo: string): string {
  const [anio, mes] = periodo.split('-');
  return `${MESES[Number(mes) - 1] ?? mes} ${anio}`;
}

/** Primer y último día de un mes "aaaa-mm". */
export function limitesPeriodo(periodo: string): { desde: string; hasta: string } {
  const [anio, mes] = periodo.split('-').map(Number) as [number, number];
  const ultimo = new Date(Date.UTC(anio, mes, 0)).getUTCDate();
  return { desde: `${periodo}-01`, hasta: `${periodo}-${String(ultimo).padStart(2, '0')}` };
}

/**
 * Cuentas que usa la centralización. Cada empresa elige las suyas; si no lo ha hecho,
 * se sugieren las del plan base por su código.
 */
export const CUENTAS_INTEGRACION = [
  'clientes',
  'ventas',
  'ivaDebito',
  'proveedores',
  'mercaderias',
  'gastos',
  'ivaCredito',
  'costoVentas',
  'banco',
  'caja',
  'remuneraciones',
  'leyesSociales',
  'remuneracionesPorPagar',
  'leyesSocialesPorPagar',
  'impuestoUnico',
  'anticiposRemuneraciones',
] as const;
export type CuentaIntegracion = (typeof CUENTAS_INTEGRACION)[number];

export const DATOS_CUENTA_INTEGRACION: Record<CuentaIntegracion, { nombre: string; ayuda: string; codigoBase: string }> = {
  clientes: { nombre: 'Clientes', ayuda: 'Lo que te deben por facturas y boletas', codigoBase: '1.1.03' },
  ventas: { nombre: 'Ventas', ayuda: 'Neto y exento de lo vendido', codigoBase: '5.1.01' },
  ivaDebito: { nombre: 'IVA débito fiscal', ayuda: 'IVA de las ventas', codigoBase: '2.1.02' },
  proveedores: { nombre: 'Proveedores', ayuda: 'Lo que debes por facturas de compra', codigoBase: '2.1.01' },
  mercaderias: { nombre: 'Mercaderías', ayuda: 'Valor de la mercadería que entra y sale de bodega', codigoBase: '1.1.05' },
  gastos: { nombre: 'Gastos de compras', ayuda: 'Compras de servicios y líneas que no mueven stock', codigoBase: '4.1.07' },
  ivaCredito: { nombre: 'IVA crédito fiscal', ayuda: 'IVA de las compras', codigoBase: '1.1.06' },
  costoVentas: { nombre: 'Costo de ventas', ayuda: 'Costo promedio de lo vendido', codigoBase: '4.1.01' },
  banco: { nombre: 'Banco', ayuda: 'Pagos y cobros por transferencia, cheque o tarjeta', codigoBase: '1.1.02' },
  caja: { nombre: 'Caja', ayuda: 'Pagos y cobros en efectivo, y las boletas', codigoBase: '1.1.01' },
  remuneraciones: { nombre: 'Remuneraciones', ayuda: 'Gasto en sueldos, gratificaciones, bonos y asignaciones', codigoBase: '4.1.02' },
  leyesSociales: { nombre: 'Leyes sociales', ayuda: 'Gasto en aportes del empleador: SIS, cesantía, reforma y mutual', codigoBase: '4.1.03' },
  remuneracionesPorPagar: { nombre: 'Remuneraciones por pagar', ayuda: 'Líquido a pagar a los trabajadores', codigoBase: '2.1.03' },
  leyesSocialesPorPagar: { nombre: 'Leyes sociales por pagar', ayuda: 'Cotizaciones a pagar en Previred, menos la asignación familiar', codigoBase: '2.1.04' },
  impuestoUnico: { nombre: 'Impuesto único por pagar', ayuda: 'Impuesto retenido a los trabajadores', codigoBase: '2.1.05' },
  anticiposRemuneraciones: { nombre: 'Anticipo de remuneraciones', ayuda: 'Anticipos y préstamos que se descuentan en la liquidación', codigoBase: '1.1.09' },
};

/** Qué cuentas necesita cada centralización. */
export const CUENTAS_POR_CENTRALIZACION: Record<TipoCentralizacion, CuentaIntegracion[]> = {
  ventas: ['clientes', 'ventas', 'ivaDebito'],
  cobros: ['clientes', 'banco', 'caja'],
  compras: ['proveedores', 'mercaderias', 'gastos', 'ivaCredito'],
  pagos: ['proveedores', 'banco', 'caja'],
  costo_ventas: ['costoVentas', 'mercaderias'],
  remuneraciones: ['remuneraciones', 'leyesSociales', 'remuneracionesPorPagar', 'leyesSocialesPorPagar', 'impuestoUnico', 'anticiposRemuneraciones'],
};

export const configuracionContableSchema = z.object(
  Object.fromEntries(CUENTAS_INTEGRACION.map((c) => [c, z.number().int().positive().nullable()])) as Record<
    CuentaIntegracion,
    z.ZodNullable<z.ZodNumber>
  >,
);
export type ConfiguracionContable = z.infer<typeof configuracionContableSchema>;

export const centralizarSchema = z.object({
  periodo: periodoSchema,
  tipos: z.array(z.enum(TIPOS_CENTRALIZACION)).min(1).optional(),
});

// ─── Balance de 8 columnas ───────────────────────────────────────────────────

export interface SumasCuenta {
  codigo: string;
  nombre: string;
  tipo: TipoCuenta;
  debe: number;
  haber: number;
}

export interface ColumnasBalance {
  debitos: number;
  creditos: number;
  deudor: number;
  acreedor: number;
  activo: number;
  pasivo: number;
  perdida: number;
  ganancia: number;
}

export interface FilaBalance extends ColumnasBalance {
  codigo: string;
  nombre: string;
}

export interface Balance {
  filas: FilaBalance[];
  subtotales: ColumnasBalance;
  /** Utilidad (positiva) o pérdida (negativa) del período. */
  resultado: number;
  totales: ColumnasBalance;
}

const columnasEnCero = (): ColumnasBalance => ({
  debitos: 0,
  creditos: 0,
  deudor: 0,
  acreedor: 0,
  activo: 0,
  pasivo: 0,
  perdida: 0,
  ganancia: 0,
});

/**
 * Balance tributario de 8 columnas: sumas (débitos y créditos), saldos (deudor y acreedor),
 * inventario (activo y pasivo) y resultados (pérdida y ganancia).
 * El saldo deudor de una cuenta de balance va al activo y el acreedor al pasivo; en las de
 * resultado, el deudor va a pérdida y el acreedor a ganancia. La utilidad o pérdida se suma
 * donde falta para que las columnas cuadren de a pares.
 */
export function calcularBalance(cuentas: SumasCuenta[]): Balance {
  const filas: FilaBalance[] = cuentas
    .filter((c) => c.debe !== 0 || c.haber !== 0)
    .sort((a, b) => compararCodigos(a.codigo, b.codigo))
    .map((c) => {
      const saldo = c.debe - c.haber;
      const deudor = saldo > 0 ? saldo : 0;
      const acreedor = saldo < 0 ? -saldo : 0;
      const resultado = esCuentaDeResultado(c.tipo);
      return {
        codigo: c.codigo,
        nombre: c.nombre,
        debitos: c.debe,
        creditos: c.haber,
        deudor,
        acreedor,
        activo: resultado ? 0 : deudor,
        pasivo: resultado ? 0 : acreedor,
        perdida: resultado ? deudor : 0,
        ganancia: resultado ? acreedor : 0,
      };
    });

  const subtotales = columnasEnCero();
  for (const f of filas) {
    for (const k of Object.keys(subtotales) as (keyof ColumnasBalance)[]) subtotales[k] += f[k];
  }
  const resultado = subtotales.ganancia - subtotales.perdida;
  const totales = { ...subtotales };
  if (resultado > 0) {
    totales.pasivo += resultado;
    totales.perdida += resultado;
  } else if (resultado < 0) {
    totales.activo -= resultado;
    totales.ganancia -= resultado;
  }
  return { filas, subtotales, resultado, totales };
}
