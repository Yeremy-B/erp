import { z } from 'zod';
import { calcularTotales, fechaSchema, LINEAS_MAXIMAS, lineaCalculable, lineaVentaSchema, type LineaParaCalcular } from './ventas.ts';

/**
 * Compras: facturas y notas de crédito que llegan de los proveedores, y los pagos que se les
 * hacen. El folio es el del proveedor, no uno de este sistema.
 */
export const TIPOS_DOCUMENTO_COMPRA = ['factura', 'nota_credito'] as const;
export type TipoDocumentoCompra = (typeof TIPOS_DOCUMENTO_COMPRA)[number];

export const NOMBRE_DOCUMENTO_COMPRA: Record<TipoDocumentoCompra, string> = {
  factura: 'Factura de compra',
  nota_credito: 'Nota de crédito de compra',
};

export const ESTADOS_DOCUMENTO_COMPRA = ['registrado', 'anulado'] as const;
export type EstadoDocumentoCompra = (typeof ESTADOS_DOCUMENTO_COMPRA)[number];

export const MEDIOS_PAGO = ['transferencia', 'cheque', 'efectivo', 'tarjeta', 'otro'] as const;
export type MedioPago = (typeof MEDIOS_PAGO)[number];

export const NOMBRE_MEDIO_PAGO: Record<MedioPago, string> = {
  transferencia: 'Transferencia',
  cheque: 'Cheque',
  efectivo: 'Efectivo',
  tarjeta: 'Tarjeta',
  otro: 'Otro',
};

/**
 * Diferencia de IVA que se acepta frente al cálculo del sistema. Algunos proveedores calculan
 * el IVA línea por línea y su documento difiere en unos pesos; se registra el IVA del papel.
 */
export const TOLERANCIA_IVA = 10;

/** Las líneas de compra son iguales a las de venta: el precio es el costo neto del proveedor. */
export const lineaCompraSchema = lineaVentaSchema;
export type LineaCompra = z.infer<typeof lineaCompraSchema>;

const textoOpcional = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .optional()
    .nullable()
    .transform((v) => (v ? v : null));

export const documentoCompraSchema = z
  .object({
    tipo: z.enum(TIPOS_DOCUMENTO_COMPRA),
    /** Folio que trae el documento del proveedor. */
    folio: z.number({ error: 'Escribe el folio del documento' }).int('El folio es un número entero').positive('El folio debe ser mayor que cero').max(9_999_999_999),
    fecha: fechaSchema,
    /** Si falta, la fecha más el plazo de pago del proveedor. */
    fechaVencimiento: fechaSchema.optional().nullable(),
    terceroId: z.number({ error: 'Elige el proveedor' }).int().positive('Elige el proveedor'),
    /** Nota de crédito: la factura de compra que corrige. */
    referenciaId: z.number().int().positive().optional().nullable(),
    /** Bodega a la que entra la mercadería. Si falta, la primera bodega activa. */
    bodegaId: z.number().int().positive().optional().nullable(),
    /** Nota de crédito: si la mercadería sale de bodega de vuelta al proveedor. */
    devuelveStock: z.boolean().default(true),
    /** IVA tal como viene en el documento, si difiere en unos pesos del cálculo. */
    iva: z.number().int('El IVA va en pesos enteros').min(0).optional().nullable(),
    motivo: textoOpcional(200),
    observaciones: textoOpcional(1000),
    lineas: z.array(lineaCompraSchema).min(1, 'Agrega al menos una línea').max(LINEAS_MAXIMAS),
  })
  .superRefine((d, ctx) => {
    if (d.tipo === 'nota_credito') {
      if (!d.referenciaId) ctx.addIssue({ code: 'custom', message: 'Elige la factura que corrige', path: ['referenciaId'] });
      if (!d.motivo) ctx.addIssue({ code: 'custom', message: 'Escribe el motivo de la nota de crédito', path: ['motivo'] });
    }
    if (d.fechaVencimiento && d.fechaVencimiento < d.fecha) {
      ctx.addIssue({ code: 'custom', message: 'El vencimiento no puede ser antes de la fecha del documento', path: ['fechaVencimiento'] });
    }
    if (!d.lineas.every(lineaCalculable)) return;
    const totales = calcularTotales(d.lineas);
    if (d.iva != null && Math.abs(d.iva - totales.iva) > TOLERANCIA_IVA) {
      ctx.addIssue({
        code: 'custom',
        message: `El IVA solo puede diferir en ${TOLERANCIA_IVA} pesos del 19 % del neto`,
        path: ['iva'],
      });
    }
    if (totales.total <= 0) ctx.addIssue({ code: 'custom', message: 'El total debe ser mayor que cero', path: ['lineas'] });
    if (!Number.isSafeInteger(totales.total) || totales.total > 1e14) {
      ctx.addIssue({ code: 'custom', message: 'El total es demasiado grande', path: ['lineas'] });
    }
  });
export type DocumentoCompraNuevo = z.infer<typeof documentoCompraSchema>;

/** Totales del documento con el IVA del papel, si se indicó. */
export function totalesDeCompra(datos: { lineas: LineaParaCalcular[]; iva?: number | null }) {
  const calculado = calcularTotales(datos.lineas);
  const iva = datos.iva ?? calculado.iva;
  return { neto: calculado.neto, exento: calculado.exento, iva, total: calculado.neto + calculado.exento + iva };
}

export const pagoCompraSchema = z.object({
  fecha: fechaSchema,
  monto: z.number({ error: 'Escribe el monto' }).int('El monto va en pesos enteros').positive('El monto debe ser mayor que cero').max(1e14),
  medio: z.enum(MEDIOS_PAGO, { error: 'Elige el medio de pago' }),
  /** N° de transferencia o de cheque. */
  referencia: textoOpcional(60),
  nota: textoOpcional(200),
});
export type PagoCompraNuevo = z.infer<typeof pagoCompraSchema>;

export const anularCompraSchema = z.object({
  motivo: z.string().trim().min(1, 'Escribe por qué se anula').max(200),
});
