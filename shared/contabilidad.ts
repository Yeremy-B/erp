import { z } from 'zod';
import { simplificar } from './celdas.ts';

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
