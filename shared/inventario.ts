import { z } from 'zod';
import { CANTIDAD_MAXIMA, PRECIO_MAXIMO, cantidadEnMilesimas } from './ventas.ts';

/**
 * Inventario: existencias por bodega y costo promedio ponderado por producto.
 * Solo los productos de tipo "producto" llevan stock; los servicios no.
 * Las cantidades se calculan en milésimas (enteros) para no arrastrar errores de decimales.
 */
export const TIPOS_MOVIMIENTO = [
  'inventario_inicial',
  'entrada',
  'salida',
  'traspaso_salida',
  'traspaso_entrada',
  'venta',
  'devolucion_venta',
  'compra',
  'devolucion_compra',
  'anulacion_compra',
] as const;
export type TipoMovimiento = (typeof TIPOS_MOVIMIENTO)[number];

export const NOMBRE_TIPO_MOVIMIENTO: Record<TipoMovimiento, string> = {
  inventario_inicial: 'Inventario inicial',
  entrada: 'Entrada por ajuste',
  salida: 'Salida por ajuste',
  traspaso_salida: 'Traspaso a otra bodega',
  traspaso_entrada: 'Traspaso desde otra bodega',
  venta: 'Venta',
  devolucion_venta: 'Devolución de venta',
  compra: 'Compra',
  devolucion_compra: 'Devolución a proveedor',
  anulacion_compra: 'Anulación de compra',
};

/** Movimientos que una persona registra a mano. Los demás nacen de otros documentos. */
export const TIPOS_MOVIMIENTO_MANUAL = ['entrada', 'salida', 'traspaso'] as const;
export type TipoMovimientoManual = (typeof TIPOS_MOVIMIENTO_MANUAL)[number];

export const NOMBRE_MOVIMIENTO_MANUAL: Record<TipoMovimientoManual, string> = {
  entrada: 'Entrada (ajuste)',
  salida: 'Salida (ajuste, merma o consumo)',
  traspaso: 'Traspaso entre bodegas',
};

/** Cantidad en milésimas, exigiendo que sea exacta. */
export function aMilesimas(cantidad: number): number {
  const mil = cantidadEnMilesimas(cantidad);
  if (mil === null) throw new Error('La cantidad admite hasta 3 decimales');
  return mil;
}

/** Valor en pesos de una cantidad (en milésimas) a un costo unitario, redondeado al peso. */
export function valorDeCantidad(milesimas: number, costoUnitario: number): number {
  const signo = milesimas < 0 ? -1 : 1;
  return signo * Number((BigInt(Math.abs(milesimas)) * BigInt(costoUnitario) + 500n) / 1000n);
}

/**
 * Costo de sacar una cantidad del total valorizado, al costo promedio. Si sale todo,
 * sale el valor completo, para que no queden pesos sueltos por redondeo.
 */
export function costoDeSalida(salidaMil: number, totalMil: number, valorTotal: number): number {
  if (totalMil <= 0) return 0;
  if (salidaMil >= totalMil) return valorTotal;
  return Number((BigInt(valorTotal) * BigInt(salidaMil) * 2n + BigInt(totalMil)) / (2n * BigInt(totalMil)));
}

/** Costo unitario promedio con hasta 2 decimales, para mostrar. */
export function costoPromedio(cantidad: number, valor: number): number {
  if (cantidad <= 0) return 0;
  return Math.round((valor / cantidad) * 100) / 100;
}

const textoOpcional = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .optional()
    .transform((v) => (v ? v : undefined));

export const codigoBodegaSchema = z
  .string()
  .trim()
  .min(1, 'Falta el código de la bodega')
  .max(20, 'El código de bodega tiene hasta 20 caracteres')
  .transform((v) => v.toUpperCase());

export const bodegaSchema = z.object({
  codigo: codigoBodegaSchema,
  nombre: z.string().trim().min(1, 'Falta el nombre de la bodega').max(120),
  direccion: textoOpcional(200),
  activa: z.boolean().default(true),
});

const cantidadSchema = z
  .number()
  .positive('La cantidad debe ser mayor que cero')
  .max(CANTIDAD_MAXIMA)
  .refine((v) => cantidadEnMilesimas(v) !== null, 'La cantidad admite hasta 3 decimales');

const fechaSchema = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, 'La fecha no es válida')
  .refine((v) => {
    const f = new Date(`${v}T00:00:00Z`);
    return !Number.isNaN(f.getTime()) && f.toISOString().startsWith(v);
  }, 'La fecha no es válida');

export const movimientoManualSchema = z
  .object({
    tipo: z.enum(TIPOS_MOVIMIENTO_MANUAL),
    fecha: fechaSchema,
    bodegaId: z.number().int().positive('Elige la bodega'),
    /** Solo para traspasos. */
    bodegaDestinoId: z.number().int().positive().optional().nullable(),
    nota: textoOpcional(200),
    lineas: z
      .array(
        z.object({
          productoId: z.number().int().positive('Elige el producto'),
          cantidad: cantidadSchema,
          /** Solo en entradas. Si falta, entra al costo promedio actual. */
          costoUnitario: z.number().int('El costo va en pesos enteros').min(0).max(PRECIO_MAXIMO).optional().nullable(),
        }),
      )
      .min(1, 'Agrega al menos un producto')
      .max(200),
  })
  .superRefine((m, ctx) => {
    if (m.tipo === 'traspaso') {
      if (!m.bodegaDestinoId) ctx.addIssue({ code: 'custom', message: 'Elige la bodega de destino', path: ['bodegaDestinoId'] });
      else if (m.bodegaDestinoId === m.bodegaId) {
        ctx.addIssue({ code: 'custom', message: 'La bodega de destino debe ser otra', path: ['bodegaDestinoId'] });
      }
    }
    if (m.tipo === 'salida' && !m.nota) {
      ctx.addIssue({ code: 'custom', message: 'Escribe el motivo de la salida', path: ['nota'] });
    }
  });
export type MovimientoManual = z.infer<typeof movimientoManualSchema>;
