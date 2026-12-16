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
  'ajuste_costo_venta',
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
  ajuste_costo_venta: 'Ajuste de costo por venta sin stock',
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

/** a × b / c redondeado al peso más cercano (c distinto de cero), sin perder precisión. */
export function proporcion(a: number, b: number, c: number): number {
  let num = BigInt(a) * BigInt(b);
  let den = BigInt(c);
  if (den < 0n) {
    num = -num;
    den = -den;
  }
  const signo = num < 0n ? -1n : 1n;
  return Number(signo * ((signo * num * 2n + den) / (2n * den)));
}

/** Último costo conocido de un producto: valor en pesos de una cantidad en milésimas. */
export interface CostoReferencia {
  valor: number;
  milesimas: number;
}

/**
 * Costo (positivo) de una salida que puede dejar el stock negativo, como una venta sin stock.
 * Mientras alcanza, sale al costo promedio como siempre. Lo que falta sale al mismo promedio; si
 * ya no queda stock valorizado, al último costo conocido del producto (o a cero si nunca tuvo uno).
 */
export function costoDeSalidaPromedio(
  salidaMil: number,
  totalMil: number,
  valorTotal: number,
  referencia: CostoReferencia | null,
): number {
  if (salidaMil <= totalMil) return costoDeSalida(salidaMil, totalMil, valorTotal);
  if (totalMil > 0) return valorTotal + proporcion(valorTotal, salidaMil - totalMil, totalMil);
  if (totalMil < 0 && valorTotal < 0) return proporcion(valorTotal, salidaMil, totalMil);
  if (referencia && referencia.milesimas > 0) return proporcion(referencia.valor, salidaMil, referencia.milesimas);
  return 0;
}

/**
 * Cuando entra mercadería y el stock estaba negativo, la parte que cubre lo vendido sin stock
 * se costeó al promedio de ese momento. Devuelve la diferencia entre lo que cuesta de verdad
 * esa parte (al costo de la entrada) y lo que se registró: positiva si lo vendido costó más.
 */
export function diferenciaAlCubrir(entradaMil: number, costoEntrada: number, totalMil: number, valorTotal: number): number {
  if (totalMil >= 0 || entradaMil <= 0) return 0;
  const negativoMil = -totalMil;
  const cubiertoMil = Math.min(entradaMil, negativoMil);
  const registrado = cubiertoMil === negativoMil ? -valorTotal : proporcion(-valorTotal, cubiertoMil, negativoMil);
  const real = cubiertoMil === entradaMil ? costoEntrada : proporcion(costoEntrada, cubiertoMil, entradaMil);
  return real - registrado;
}

/** Costo unitario promedio con hasta 2 decimales, para mostrar. Con stock negativo, el que se usa al vender. */
export function costoPromedio(cantidad: number, valor: number): number {
  if (cantidad === 0) return 0;
  const promedio = valor / cantidad;
  return promedio > 0 ? Math.round(promedio * 100) / 100 : 0;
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
