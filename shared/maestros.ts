import { z } from 'zod';
import { validarRut } from './rut.ts';
import { simplificar } from './celdas.ts';

export const TIPOS_PRODUCTO = ['producto', 'servicio'] as const;
export type TipoProducto = (typeof TIPOS_PRODUCTO)[number];
export const NOMBRE_TIPO_PRODUCTO: Record<TipoProducto, string> = { producto: 'Producto', servicio: 'Servicio' };

export function parsearTipoProducto(valor: unknown): TipoProducto | null {
  if (valor === null || valor === undefined || valor === '') return 'producto';
  const t = simplificar(String(valor));
  if (['producto', 'productos', 'bien', 'articulo'].includes(t)) return 'producto';
  if (['servicio', 'servicios'].includes(t)) return 'servicio';
  return null;
}

const opcional = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .optional()
    .nullable()
    .transform((v) => (v ? v : null));

export const terceroSchema = z
  .object({
    rut: z.string().trim().refine(validarRut, 'El RUT no es válido'),
    razonSocial: z.string().trim().min(1, 'Falta la razón social').max(200),
    giro: opcional(200),
    direccion: opcional(200),
    comuna: opcional(100),
    ciudad: opcional(100),
    email: opcional(200)
      .transform((v) => (v ? v.toLowerCase() : null))
      .refine((v) => v === null || z.string().email().safeParse(v).success, 'El email no es válido'),
    telefono: opcional(30),
    esCliente: z.boolean().default(false),
    esProveedor: z.boolean().default(false),
    plazoPagoDias: z.number().int().min(0).max(365, 'El plazo va de 0 a 365 días').default(0),
    activo: z.boolean().default(true),
  })
  .refine((t) => t.esCliente || t.esProveedor, {
    message: 'Marca si es cliente, proveedor o ambos',
    path: ['esCliente'],
  });
export type TerceroNuevo = z.infer<typeof terceroSchema>;

export const productoSchema = z.object({
  codigo: z
    .string()
    .trim()
    .min(1, 'Falta el código')
    .max(40)
    .regex(/^[0-9A-Za-z][0-9A-Za-z.\-_/]*$/, 'El código solo lleva letras, números, puntos o guiones'),
  nombre: z.string().trim().min(1, 'Falta el nombre').max(200),
  tipo: z.enum(TIPOS_PRODUCTO).default('producto'),
  unidad: z.string().trim().min(1).max(20).default('UN'),
  precioNeto: z.number().int('El precio va en pesos enteros').min(0).max(1e12).default(0),
  exento: z.boolean().default(false),
  activo: z.boolean().default(true),
});
export type ProductoNuevo = z.infer<typeof productoSchema>;
