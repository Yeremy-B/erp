import { z } from 'zod';
import { validarRut } from './rut.ts';
import { ROLES_INTERNOS } from './roles.ts';

/** Esquemas de validación compartidos entre formularios y API. */

const texto = (max: number) => z.string().trim().min(1, 'Es obligatorio').max(max);
const textoOpcional = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .optional()
    .nullable()
    .transform((v) => (v ? v : null));

export const rutSchema = z.string().trim().refine(validarRut, 'El RUT no es válido');

export const emailSchema = z.string().trim().toLowerCase().email('El email no es válido').max(200);

export const passwordSchema = z
  .string()
  .min(8, 'La contraseña debe tener al menos 8 caracteres')
  .max(200);

export const empresaSchema = z.object({
  rut: rutSchema,
  razonSocial: texto(200),
  giro: texto(200),
  direccion: texto(200),
  comuna: texto(100),
  ciudad: texto(100),
  email: z
    .string()
    .trim()
    .max(200)
    .optional()
    .nullable()
    .transform((v) => (v ? v.toLowerCase() : null))
    .refine((v) => v === null || z.string().email().safeParse(v).success, 'El email no es válido'),
  telefono: textoOpcional(30),
});

export const configuracionInicialSchema = z.object({
  nombre: texto(120),
  email: emailSchema,
  password: passwordSchema,
  empresa: empresaSchema,
});

export const loginSchema = z.object({
  email: emailSchema,
  password: z.string().min(1, 'Ingresa tu contraseña'),
});

export const cambiarPasswordSchema = z.object({
  actual: z.string().min(1),
  nueva: passwordSchema,
});

// El rol trabajador no se da desde Usuarios: se da desde la ficha del trabajador, que lo enlaza.
export const rolSchema = z.enum(ROLES_INTERNOS);

export const nuevoUsuarioSchema = z.object({
  nombre: texto(120),
  email: emailSchema,
  rol: rolSchema,
});

export const cambioUsuarioSchema = z
  .object({
    rol: rolSchema.optional(),
    activo: z.boolean().optional(),
  })
  .refine((v) => v.rol !== undefined || v.activo !== undefined, 'No hay cambios');

// ─── Modo práctica ───────────────────────────────────────────────────────────

export const alumnoSchema = z.object({ nombre: texto(120), email: emailSchema });

/** Alta de alumnos, de a uno o una lista pegada desde Excel. */
export const nuevosAlumnosSchema = z.object({
  alumnos: z.array(alumnoSchema).min(1, 'Agrega al menos un alumno').max(100, 'Agrega hasta 100 alumnos por vez'),
});

export const nuevoProfesorSchema = z.object({ nombre: texto(120), email: emailSchema });

export const revisionPracticaSchema = z.object({
  /** Nota chilena de 1,0 a 7,0. Opcional: puede ser solo un comentario. */
  nota: z
    .number({ message: 'La nota debe ser un número' })
    .min(1, 'La nota va de 1,0 a 7,0')
    .max(7, 'La nota va de 1,0 a 7,0')
    .refine((n) => Number.isInteger(Math.round(n * 10)) && Math.abs(n * 10 - Math.round(n * 10)) < 1e-9, 'La nota lleva un decimal')
    .optional()
    .nullable()
    .transform((v) => v ?? null),
  comentario: texto(2000),
});
