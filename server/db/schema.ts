import {
  pgTable,
  pgEnum,
  serial,
  integer,
  varchar,
  text,
  boolean,
  timestamp,
  jsonb,
  primaryKey,
  index,
  customType,
} from 'drizzle-orm/pg-core';
import { ROLES } from '../../shared/roles.ts';

/**
 * Regla para todos los módulos que vienen: cada tabla de negocio lleva empresa_id,
 * así el mismo sistema sirve a varias empresas sin mezclar sus datos.
 */

export const rolEnum = pgEnum('rol', ROLES);

export const empresas = pgTable('empresas', {
  id: serial('id').primaryKey(),
  // Se guarda sin puntos y con guion: 76123456-7
  rut: varchar('rut', { length: 12 }).notNull().unique(),
  razonSocial: varchar('razon_social', { length: 200 }).notNull(),
  giro: varchar('giro', { length: 200 }).notNull(),
  direccion: varchar('direccion', { length: 200 }).notNull(),
  comuna: varchar('comuna', { length: 100 }).notNull(),
  ciudad: varchar('ciudad', { length: 100 }).notNull(),
  email: varchar('email', { length: 200 }),
  telefono: varchar('telefono', { length: 30 }),
  creadaEn: timestamp('creada_en', { withTimezone: true }).notNull().defaultNow(),
});

export const usuarios = pgTable('usuarios', {
  id: serial('id').primaryKey(),
  nombre: varchar('nombre', { length: 120 }).notNull(),
  // Siempre en minúsculas
  email: varchar('email', { length: 200 }).notNull().unique(),
  passwordHash: text('password_hash').notNull(),
  debeCambiarPassword: boolean('debe_cambiar_password').notNull().default(false),
  creadoEn: timestamp('creado_en', { withTimezone: true }).notNull().defaultNow(),
});

/** Un usuario puede estar en varias empresas, con un rol distinto en cada una. */
export const usuarioEmpresa = pgTable(
  'usuario_empresa',
  {
    usuarioId: integer('usuario_id')
      .notNull()
      .references(() => usuarios.id, { onDelete: 'cascade' }),
    empresaId: integer('empresa_id')
      .notNull()
      .references(() => empresas.id, { onDelete: 'cascade' }),
    rol: rolEnum('rol').notNull(),
    activo: boolean('activo').notNull().default(true),
    creadoEn: timestamp('creado_en', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.usuarioId, t.empresaId] }), index('usuario_empresa_empresa_idx').on(t.empresaId)],
);

/** Registro de acciones importantes. No se edita ni se borra. */
export const auditoria = pgTable(
  'auditoria',
  {
    id: serial('id').primaryKey(),
    empresaId: integer('empresa_id').references(() => empresas.id, { onDelete: 'set null' }),
    usuarioId: integer('usuario_id').references(() => usuarios.id, { onDelete: 'set null' }),
    accion: varchar('accion', { length: 60 }).notNull(),
    entidad: varchar('entidad', { length: 60 }).notNull(),
    entidadId: varchar('entidad_id', { length: 60 }),
    detalle: jsonb('detalle'),
    fecha: timestamp('fecha', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index('auditoria_empresa_fecha_idx').on(t.empresaId, t.fecha)],
);

const bytea = customType<{ data: Buffer; driverData: Buffer }>({
  dataType() {
    return 'bytea';
  },
});

/**
 * Documentos que se suben y descargan (contratos, liquidaciones, facturas en PDF, etc.).
 * entidad y entidad_id los enlazan a lo que pertenecen (por ejemplo un trabajador)
 * cuando existan esos módulos.
 */
export const documentos = pgTable(
  'documentos',
  {
    id: serial('id').primaryKey(),
    empresaId: integer('empresa_id')
      .notNull()
      .references(() => empresas.id, { onDelete: 'cascade' }),
    nombre: varchar('nombre', { length: 255 }).notNull(),
    tipoMime: varchar('tipo_mime', { length: 120 }).notNull(),
    tamano: integer('tamano').notNull(),
    categoria: varchar('categoria', { length: 40 }).notNull().default('general'),
    entidad: varchar('entidad', { length: 60 }),
    entidadId: varchar('entidad_id', { length: 60 }),
    descripcion: varchar('descripcion', { length: 500 }),
    subidoPor: integer('subido_por').references(() => usuarios.id, { onDelete: 'set null' }),
    subidoEn: timestamp('subido_en', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index('documentos_empresa_idx').on(t.empresaId, t.subidoEn),
    index('documentos_entidad_idx').on(t.empresaId, t.entidad, t.entidadId),
  ],
);

/**
 * El contenido va en una tabla aparte para que listar documentos no cargue los archivos.
 * Se guarda en PostgreSQL para que funcione en cualquier hosting; más adelante se puede
 * mover a un almacenamiento de archivos (por ejemplo Supabase Storage) sin cambiar la API.
 */
export const documentosContenido = pgTable('documentos_contenido', {
  documentoId: integer('documento_id')
    .primaryKey()
    .references(() => documentos.id, { onDelete: 'cascade' }),
  contenido: bytea('contenido').notNull(),
});
