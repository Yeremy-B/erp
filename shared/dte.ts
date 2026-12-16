import { z } from 'zod';
import { fechaSchema, type TipoDocumentoVenta } from './ventas.ts';

/**
 * Documentos tributarios electrónicos (DTE). El sistema no firma ni envía al SII por su cuenta:
 * arma el documento con el formato del SII y lo entrega a un proveedor autorizado, que tiene el
 * certificado digital y los folios (CAF) de la empresa. Por ahora solo se trabaja en el ambiente
 * de pruebas (certificación) del SII, o en una simulación que no sale del sistema.
 */

export const PROVEEDORES_DTE = ['simulado', 'libredte'] as const;
export type ProveedorDte = (typeof PROVEEDORES_DTE)[number];

export const NOMBRE_PROVEEDOR_DTE: Record<ProveedorDte, string> = {
  simulado: 'Simulación (no se envía al SII)',
  libredte: 'LibreDTE, ambiente de pruebas del SII',
};

/** Ambiente en el que quedó cada documento. Producción se habilita en otra etapa. */
export const AMBIENTES_DTE = ['simulacion', 'certificacion'] as const;
export type AmbienteDte = (typeof AMBIENTES_DTE)[number];

export const AMBIENTE_DE_PROVEEDOR: Record<ProveedorDte, AmbienteDte> = {
  simulado: 'simulacion',
  libredte: 'certificacion',
};

export const NOMBRE_AMBIENTE_DTE: Record<AmbienteDte, string> = {
  simulacion: 'Simulación',
  certificacion: 'Pruebas SII',
};

export const ESTADOS_DTE = ['pendiente', 'enviado', 'aceptado', 'aceptado_reparos', 'rechazado', 'error'] as const;
export type EstadoDte = (typeof ESTADOS_DTE)[number];

export const NOMBRE_ESTADO_DTE: Record<EstadoDte, string> = {
  pendiente: 'Enviando',
  enviado: 'Enviado, esperando al SII',
  aceptado: 'Aceptado',
  aceptado_reparos: 'Aceptado con reparos',
  rechazado: 'Rechazado',
  error: 'No se pudo emitir',
};

/** Estados con los que se puede volver a intentar la emisión. */
export const ESTADOS_REINTENTABLES: EstadoDte[] = ['rechazado', 'error'];

/** Estados que cuentan como documento vigente ante el SII (o la simulación). */
export const ESTADOS_VIGENTES: EstadoDte[] = ['enviado', 'aceptado', 'aceptado_reparos'];

export const TIPOS_DTE = [33, 34, 39, 41, 61] as const;
export type TipoDte = (typeof TIPOS_DTE)[number];

export const NOMBRE_TIPO_DTE: Record<TipoDte, string> = {
  33: 'Factura electrónica',
  34: 'Factura no afecta o exenta electrónica',
  39: 'Boleta electrónica',
  41: 'Boleta exenta electrónica',
  61: 'Nota de crédito electrónica',
};

export function esBoletaDte(tipo: TipoDte): boolean {
  return tipo === 39 || tipo === 41;
}

/**
 * Código del SII para un documento de venta. Una factura o boleta sin nada afecto a IVA va
 * como exenta. Las cotizaciones no son documentos tributarios.
 */
export function tipoDteDe(tipo: TipoDocumentoVenta, neto: number, exento: number): TipoDte | null {
  const soloExento = neto === 0 && exento > 0;
  switch (tipo) {
    case 'factura':
      return soloExento ? 34 : 33;
    case 'boleta':
      return soloExento ? 41 : 39;
    case 'nota_credito':
      return 61;
    default:
      return null;
  }
}

/** RUT genérico que el SII acepta para una boleta o su nota de crédito sin datos del comprador. */
export const RUT_SIN_RECEPTOR = '66666666-6';

/**
 * Código de referencia de una nota de crédito: 1 anula el documento completo, 3 corrige montos.
 * La corrección de solo texto (código 2) no se usa todavía.
 */
export function codigoReferenciaNotaCredito(totalNota: number, totalReferencia: number, yaCorregido: number): 1 | 3 {
  return yaCorregido === 0 && totalNota === totalReferencia ? 1 : 3;
}

const actecoSchema = z
  .number({ error: 'El código de actividad tiene 6 dígitos' })
  .int('El código de actividad tiene 6 dígitos')
  .min(100000, 'El código de actividad tiene 6 dígitos')
  .max(999999, 'El código de actividad tiene 6 dígitos');

export const configuracionDteSchema = z.object({
  proveedor: z.enum(PROVEEDORES_DTE, { error: 'Elige cómo se emiten los documentos' }),
  /** Giro tal como va en el DTE: el SII acepta hasta 80 caracteres. */
  giro: z.string().trim().min(1, 'Escribe el giro').max(80, 'El giro del DTE admite hasta 80 caracteres'),
  /** Códigos de actividad económica del SII (hasta 4). */
  actecos: z.array(actecoSchema).min(1, 'Agrega al menos un código de actividad').max(4, 'El SII admite hasta 4 códigos de actividad'),
  /** Código de sucursal que asigna el SII, si la empresa emite desde una sucursal registrada. */
  codigoSucursal: z.number().int().positive().max(999_999_999).optional().nullable().transform((v) => v ?? null),
  /** Resolución que autoriza a emitir: en pruebas el número es 0 y la fecha es la de postulación. */
  resolucionNumero: z.number().int().min(0).max(999_999),
  resolucionFecha: fechaSchema,
});
export type ConfiguracionDte = z.infer<typeof configuracionDteSchema>;

/** Largos máximos del formato del SII. Los textos más largos se cortan al armar el documento. */
export const LARGOS_DTE = {
  razonSocial: 100,
  giroReceptor: 40,
  direccion: 70,
  comuna: 20,
  ciudad: 20,
  nombreItem: 80,
  codigoItem: 35,
  unidad: 4,
  razonReferencia: 90,
} as const;
