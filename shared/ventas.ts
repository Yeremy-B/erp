import { z } from 'zod';
import { calcularIva } from './montos.ts';

/**
 * Documentos de venta internos. Hasta la etapa de facturación electrónica no se envían
 * al SII, así que no tienen validez tributaria: sus folios son solo de este sistema.
 */
export const TIPOS_DOCUMENTO_VENTA = ['cotizacion', 'factura', 'boleta', 'nota_credito'] as const;
export type TipoDocumentoVenta = (typeof TIPOS_DOCUMENTO_VENTA)[number];

export const NOMBRE_DOCUMENTO_VENTA: Record<TipoDocumentoVenta, string> = {
  cotizacion: 'Cotización',
  factura: 'Factura',
  boleta: 'Boleta',
  nota_credito: 'Nota de crédito',
};

export const ESTADOS_DOCUMENTO_VENTA = ['emitido', 'anulado'] as const;
export type EstadoDocumentoVenta = (typeof ESTADOS_DOCUMENTO_VENTA)[number];

/** Documentos a los que se les puede hacer una nota de crédito. */
export const ACEPTAN_NOTA_CREDITO: TipoDocumentoVenta[] = ['factura', 'boleta'];

/** Límites que mantienen los cálculos dentro de los enteros seguros de JavaScript. */
export const CANTIDAD_MAXIMA = 1_000_000;
export const PRECIO_MAXIMO = 1_000_000_000;
export const LINEAS_MAXIMAS = 200;

export interface LineaParaCalcular {
  cantidad: number;
  precioUnitario: number;
  descuento: number;
  exento: boolean;
}

/** Cantidad en milésimas (1,5 → 1500). Devuelve null si tiene más de 3 decimales. */
export function cantidadEnMilesimas(cantidad: number): number | null {
  const mil = Math.round(cantidad * 1000);
  return Math.abs(mil - cantidad * 1000) < 1e-6 ? mil : null;
}

/**
 * Neto de una línea: cantidad × precio, redondeado al peso, menos el descuento.
 * Se calcula con enteros grandes para que 0,333 × 3 no arrastre errores de decimales.
 */
export function netoDeLinea(linea: Pick<LineaParaCalcular, 'cantidad' | 'precioUnitario' | 'descuento'>): number {
  const mil = cantidadEnMilesimas(linea.cantidad);
  if (mil === null) throw new Error('La cantidad admite hasta 3 decimales');
  const bruto = (BigInt(mil) * BigInt(linea.precioUnitario) + 500n) / 1000n;
  return Number(bruto) - linea.descuento;
}

export interface Totales {
  /** Suma de líneas afectas a IVA. */
  neto: number;
  /** Suma de líneas exentas. */
  exento: number;
  iva: number;
  total: number;
}

/** Totales del documento. El IVA se calcula una vez sobre el neto total, como lo hace el SII. */
export function calcularTotales(lineas: LineaParaCalcular[]): Totales {
  let neto = 0;
  let exento = 0;
  for (const l of lineas) {
    const monto = netoDeLinea(l);
    if (l.exento) exento += monto;
    else neto += monto;
  }
  const iva = calcularIva(neto);
  return { neto, exento, iva, total: neto + exento + iva };
}

const textoOpcional = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .optional()
    .nullable()
    .transform((v) => (v ? v : null));

export const fechaSchema = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, 'La fecha no es válida')
  .refine((v) => !Number.isNaN(new Date(`${v}T00:00:00Z`).getTime()) && new Date(`${v}T00:00:00Z`).toISOString().startsWith(v), 'La fecha no es válida');

/** True si la línea tiene números con los que se puede calcular su monto. */
export function lineaCalculable(l: { cantidad: unknown; precioUnitario: unknown; descuento?: unknown }): boolean {
  return (
    typeof l.cantidad === 'number' &&
    l.cantidad > 0 &&
    l.cantidad <= CANTIDAD_MAXIMA &&
    cantidadEnMilesimas(l.cantidad) !== null &&
    Number.isSafeInteger(l.precioUnitario) &&
    (l.precioUnitario as number) >= 0 &&
    (l.precioUnitario as number) <= PRECIO_MAXIMO
  );
}

export const lineaVentaSchema = z
  .object({
    productoId: z.number().int().positive().optional().nullable(),
    codigo: textoOpcional(40),
    descripcion: z.string().trim().min(1, 'Falta la descripción de una línea').max(300),
    cantidad: z
      .number()
      .positive('La cantidad debe ser mayor que cero')
      .max(CANTIDAD_MAXIMA)
      .refine((v) => cantidadEnMilesimas(v) !== null, 'La cantidad admite hasta 3 decimales'),
    unidad: z.string().trim().min(1).max(20).default('UN'),
    precioUnitario: z.number().int('El precio va en pesos enteros').min(0).max(PRECIO_MAXIMO),
    descuento: z.number().int('El descuento va en pesos enteros').min(0).default(0),
    exento: z.boolean().default(false),
  })
  // Si la cantidad o el precio ya tienen error, esa regla avisa; aquí no se vuelve a calcular.
  .refine((l) => !lineaCalculable(l) || l.descuento <= netoDeLinea({ ...l, descuento: 0 }), {
    message: 'El descuento no puede ser mayor que el monto de la línea',
    path: ['descuento'],
  });
export type LineaVenta = z.infer<typeof lineaVentaSchema>;

export const documentoVentaSchema = z
  .object({
    tipo: z.enum(TIPOS_DOCUMENTO_VENTA),
    fecha: fechaSchema,
    terceroId: z.number().int().positive().optional().nullable(),
    /** Para una nota de crédito: la factura o boleta que corrige. Para una factura: la cotización de origen. */
    referenciaId: z.number().int().positive().optional().nullable(),
    /** Bodega de la que sale la mercadería. Si falta, la primera bodega activa. */
    bodegaId: z.number().int().positive().optional().nullable(),
    /** Nota de crédito: si la mercadería vuelve a bodega. */
    reingresaStock: z.boolean().default(true),
    motivo: textoOpcional(200),
    observaciones: textoOpcional(1000),
    lineas: z.array(lineaVentaSchema).min(1, 'Agrega al menos una línea').max(LINEAS_MAXIMAS),
  })
  .superRefine((d, ctx) => {
    if (d.tipo !== 'boleta' && !d.terceroId) {
      ctx.addIssue({ code: 'custom', message: 'Elige el cliente', path: ['terceroId'] });
    }
    if (d.tipo === 'nota_credito') {
      if (!d.referenciaId) ctx.addIssue({ code: 'custom', message: 'Elige el documento que corrige', path: ['referenciaId'] });
      if (!d.motivo) ctx.addIssue({ code: 'custom', message: 'Escribe el motivo de la nota de crédito', path: ['motivo'] });
    }
    if (!d.lineas.every(lineaCalculable)) return;
    const { total } = calcularTotales(d.lineas);
    if (total <= 0 && d.tipo !== 'cotizacion') {
      ctx.addIssue({ code: 'custom', message: 'El total debe ser mayor que cero', path: ['lineas'] });
    }
    if (!Number.isSafeInteger(total) || total > 1e14) {
      ctx.addIssue({ code: 'custom', message: 'El total es demasiado grande', path: ['lineas'] });
    }
  });
export type DocumentoVentaNuevo = z.infer<typeof documentoVentaSchema>;

export const MEDIOS_PAGO = ['transferencia', 'cheque', 'efectivo', 'tarjeta', 'otro'] as const;
export type MedioPago = (typeof MEDIOS_PAGO)[number];

export const NOMBRE_MEDIO_PAGO: Record<MedioPago, string> = {
  transferencia: 'Transferencia',
  cheque: 'Cheque',
  efectivo: 'Efectivo',
  tarjeta: 'Tarjeta',
  otro: 'Otro',
};

/** Cobro a un cliente sobre una factura de venta. */
export const cobroVentaSchema = z.object({
  fecha: fechaSchema,
  monto: z.number({ error: 'Escribe el monto' }).int('El monto va en pesos enteros').positive('El monto debe ser mayor que cero').max(1e14),
  medio: z.enum(MEDIOS_PAGO, { error: 'Elige el medio de pago' }),
  /** N° de transferencia o de cheque. */
  referencia: textoOpcional(60),
  nota: textoOpcional(200),
});
export type CobroVentaNuevo = z.infer<typeof cobroVentaSchema>;
