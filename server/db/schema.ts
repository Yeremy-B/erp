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
  bigint,
  uniqueIndex,
  date,
  numeric,
  smallint,
  type AnyPgColumn,
} from 'drizzle-orm/pg-core';
import { sql } from 'drizzle-orm';
import { ROLES } from '../../shared/roles.ts';
import { ESTADOS_ASIENTO, ORIGENES_ASIENTO, TIPOS_CUENTA } from '../../shared/contabilidad.ts';
import { TIPOS_PRODUCTO } from '../../shared/maestros.ts';
import { ESTADOS_DOCUMENTO_VENTA, TIPOS_DOCUMENTO_VENTA } from '../../shared/ventas.ts';
import { TIPOS_MOVIMIENTO } from '../../shared/inventario.ts';
import { ESTADOS_DOCUMENTO_COMPRA, MEDIOS_PAGO, TIPOS_DOCUMENTO_COMPRA } from '../../shared/compras.ts';
import {
  ESTADOS_CONTRATO,
  ESTADOS_TRABAJADOR,
  ESTADOS_VACACION,
  GRATIFICACIONES,
  TIPOS_CONTRATO,
  type Afp,
  type SistemaSalud,
  type TipoCuentaBanco,
} from '../../shared/rrhh.ts';
import { ESTADOS_LIQUIDACION, type Calculo, type Parametros } from '../../shared/remuneraciones.ts';
import { AMBIENTES_DTE, ESTADOS_DTE, PROVEEDORES_DTE } from '../../shared/dte.ts';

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
  /** Empresa de práctica de un alumno: datos ficticios, PDF marcados y facturación solo simulada. */
  esPractica: boolean('es_practica').notNull().default(false),
  /** Alumno dueño de la empresa de práctica. */
  practicaDe: integer('practica_de').references((): AnyPgColumn => usuarios.id, { onDelete: 'set null' }),
  creadaEn: timestamp('creada_en', { withTimezone: true }).notNull().defaultNow(),
});

export const usuarios = pgTable('usuarios', {
  id: serial('id').primaryKey(),
  nombre: varchar('nombre', { length: 120 }).notNull(),
  // Siempre en minúsculas
  email: varchar('email', { length: 200 }).notNull().unique(),
  passwordHash: text('password_hash').notNull(),
  debeCambiarPassword: boolean('debe_cambiar_password').notNull().default(false),
  /** Profesor: entra a revisar, solo mirando, todas las empresas de práctica. */
  esProfesor: boolean('es_profesor').notNull().default(false),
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

/** Revisiones del profesor a la empresa de práctica de un alumno: nota de 1,0 a 7,0 y comentario. */
export const revisionesPractica = pgTable(
  'revisiones_practica',
  {
    id: serial('id').primaryKey(),
    empresaId: integer('empresa_id')
      .notNull()
      .references(() => empresas.id, { onDelete: 'cascade' }),
    profesorId: integer('profesor_id').references(() => usuarios.id, { onDelete: 'set null' }),
    nota: numeric('nota', { precision: 2, scale: 1, mode: 'number' }),
    comentario: text('comentario').notNull(),
    creadaEn: timestamp('creada_en', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index('revisiones_practica_empresa_idx').on(t.empresaId, t.creadaEn)],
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

// ─── Maestros ────────────────────────────────────────────────────────────────

export const tipoCuentaEnum = pgEnum('tipo_cuenta', TIPOS_CUENTA);
export const tipoProductoEnum = pgEnum('tipo_producto', TIPOS_PRODUCTO);

/** Plan de cuentas de cada empresa. Solo las cuentas imputables reciben movimientos. */
export const cuentas = pgTable(
  'cuentas',
  {
    id: serial('id').primaryKey(),
    empresaId: integer('empresa_id')
      .notNull()
      .references(() => empresas.id, { onDelete: 'cascade' }),
    codigo: varchar('codigo', { length: 30 }).notNull(),
    nombre: varchar('nombre', { length: 150 }).notNull(),
    tipo: tipoCuentaEnum('tipo').notNull(),
    imputable: boolean('imputable').notNull().default(true),
    activa: boolean('activa').notNull().default(true),
    creadaEn: timestamp('creada_en', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex('cuentas_empresa_codigo_uq').on(t.empresaId, t.codigo)],
);

/**
 * Clientes y proveedores en una sola tabla: la misma empresa puede ser las dos cosas.
 * El RUT no se repite dentro de una empresa.
 */
export const terceros = pgTable(
  'terceros',
  {
    id: serial('id').primaryKey(),
    empresaId: integer('empresa_id')
      .notNull()
      .references(() => empresas.id, { onDelete: 'cascade' }),
    rut: varchar('rut', { length: 12 }).notNull(),
    razonSocial: varchar('razon_social', { length: 200 }).notNull(),
    giro: varchar('giro', { length: 200 }),
    direccion: varchar('direccion', { length: 200 }),
    comuna: varchar('comuna', { length: 100 }),
    ciudad: varchar('ciudad', { length: 100 }),
    email: varchar('email', { length: 200 }),
    telefono: varchar('telefono', { length: 30 }),
    esCliente: boolean('es_cliente').notNull().default(false),
    esProveedor: boolean('es_proveedor').notNull().default(false),
    /** Días de plazo para pagar (0 es al contado). */
    plazoPagoDias: integer('plazo_pago_dias').notNull().default(0),
    activo: boolean('activo').notNull().default(true),
    creadoEn: timestamp('creado_en', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex('terceros_empresa_rut_uq').on(t.empresaId, t.rut)],
);

/** Productos y servicios que la empresa vende o compra. Precio neto en pesos enteros. */
export const productos = pgTable(
  'productos',
  {
    id: serial('id').primaryKey(),
    empresaId: integer('empresa_id')
      .notNull()
      .references(() => empresas.id, { onDelete: 'cascade' }),
    codigo: varchar('codigo', { length: 40 }).notNull(),
    nombre: varchar('nombre', { length: 200 }).notNull(),
    tipo: tipoProductoEnum('tipo').notNull().default('producto'),
    unidad: varchar('unidad', { length: 20 }).notNull().default('UN'),
    precioNeto: bigint('precio_neto', { mode: 'number' }).notNull().default(0),
    /** Exento de IVA (por ejemplo algunos servicios). */
    exento: boolean('exento').notNull().default(false),
    activo: boolean('activo').notNull().default(true),
    creadoEn: timestamp('creado_en', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex('productos_empresa_codigo_uq').on(t.empresaId, t.codigo)],
);

// ─── Ventas ──────────────────────────────────────────────────────────────────

export const tipoDocumentoVentaEnum = pgEnum('tipo_documento_venta', TIPOS_DOCUMENTO_VENTA);
export const estadoDocumentoVentaEnum = pgEnum('estado_documento_venta', ESTADOS_DOCUMENTO_VENTA);

/**
 * Cotizaciones, facturas, boletas y notas de crédito. Un documento emitido no se edita
 * ni se borra: una factura o boleta se corrige con nota de crédito, y una cotización se anula.
 * Los datos del cliente se copian al emitir, para que el documento no cambie si después
 * se edita la ficha del cliente.
 */
export const documentosVenta = pgTable(
  'documentos_venta',
  {
    id: serial('id').primaryKey(),
    empresaId: integer('empresa_id')
      .notNull()
      .references(() => empresas.id, { onDelete: 'cascade' }),
    tipo: tipoDocumentoVentaEnum('tipo').notNull(),
    /** Correlativo interno por empresa y tipo de documento. */
    folio: integer('folio').notNull(),
    estado: estadoDocumentoVentaEnum('estado').notNull().default('emitido'),
    fecha: date('fecha', { mode: 'string' }).notNull(),
    fechaVencimiento: date('fecha_vencimiento', { mode: 'string' }),
    terceroId: integer('tercero_id').references(() => terceros.id, { onDelete: 'restrict' }),
    clienteRut: varchar('cliente_rut', { length: 12 }),
    clienteRazonSocial: varchar('cliente_razon_social', { length: 200 }),
    clienteGiro: varchar('cliente_giro', { length: 200 }),
    clienteDireccion: varchar('cliente_direccion', { length: 200 }),
    clienteComuna: varchar('cliente_comuna', { length: 100 }),
    clienteCiudad: varchar('cliente_ciudad', { length: 100 }),
    neto: bigint('neto', { mode: 'number' }).notNull(),
    exento: bigint('exento', { mode: 'number' }).notNull(),
    iva: bigint('iva', { mode: 'number' }).notNull(),
    total: bigint('total', { mode: 'number' }).notNull(),
    referenciaId: integer('referencia_id').references((): AnyPgColumn => documentosVenta.id, { onDelete: 'restrict' }),
    /** Bodega de la que sale (o a la que vuelve) la mercadería del documento. */
    bodegaId: integer('bodega_id').references((): AnyPgColumn => bodegas.id, { onDelete: 'restrict' }),
    motivo: varchar('motivo', { length: 200 }),
    observaciones: varchar('observaciones', { length: 1000 }),
    creadoPor: integer('creado_por').references(() => usuarios.id, { onDelete: 'set null' }),
    creadoEn: timestamp('creado_en', { withTimezone: true }).notNull().defaultNow(),
    anuladoPor: integer('anulado_por').references(() => usuarios.id, { onDelete: 'set null' }),
    anuladoEn: timestamp('anulado_en', { withTimezone: true }),
  },
  (t) => [
    uniqueIndex('documentos_venta_folio_uq').on(t.empresaId, t.tipo, t.folio),
    index('documentos_venta_fecha_idx').on(t.empresaId, t.fecha),
    index('documentos_venta_tercero_idx').on(t.empresaId, t.terceroId),
    index('documentos_venta_referencia_idx').on(t.referenciaId),
  ],
);

export const documentoVentaLineas = pgTable(
  'documento_venta_lineas',
  {
    id: serial('id').primaryKey(),
    documentoId: integer('documento_id')
      .notNull()
      .references(() => documentosVenta.id, { onDelete: 'cascade' }),
    orden: integer('orden').notNull(),
    productoId: integer('producto_id').references(() => productos.id, { onDelete: 'set null' }),
    codigo: varchar('codigo', { length: 40 }),
    descripcion: varchar('descripcion', { length: 300 }).notNull(),
    cantidad: numeric('cantidad', { precision: 14, scale: 3, mode: 'number' }).notNull(),
    unidad: varchar('unidad', { length: 20 }).notNull(),
    precioUnitario: bigint('precio_unitario', { mode: 'number' }).notNull(),
    descuento: bigint('descuento', { mode: 'number' }).notNull().default(0),
    exento: boolean('exento').notNull().default(false),
    /** Neto de la línea ya calculado: cantidad × precio − descuento. */
    monto: bigint('monto', { mode: 'number' }).notNull(),
  },
  (t) => [index('documento_venta_lineas_documento_idx').on(t.documentoId)],
);

// ─── Documentos tributarios electrónicos ─────────────────────────────────────

export const proveedorDteEnum = pgEnum('proveedor_dte', PROVEEDORES_DTE);
export const ambienteDteEnum = pgEnum('ambiente_dte', AMBIENTES_DTE);
export const estadoDteEnum = pgEnum('estado_dte', ESTADOS_DTE);

/**
 * Datos con que la empresa emite DTE. Las credenciales del proveedor no se guardan aquí:
 * van en variables de entorno del servidor.
 */
export const configuracionDte = pgTable('configuracion_dte', {
  empresaId: integer('empresa_id')
    .primaryKey()
    .references(() => empresas.id, { onDelete: 'cascade' }),
  proveedor: proveedorDteEnum('proveedor').notNull(),
  giro: varchar('giro', { length: 80 }).notNull(),
  actecos: jsonb('actecos').$type<number[]>().notNull(),
  codigoSucursal: integer('codigo_sucursal'),
  resolucionNumero: integer('resolucion_numero').notNull(),
  resolucionFecha: date('resolucion_fecha', { mode: 'string' }).notNull(),
  actualizadoPor: integer('actualizado_por').references(() => usuarios.id, { onDelete: 'set null' }),
  actualizadoEn: timestamp('actualizado_en', { withTimezone: true }).notNull().defaultNow(),
});

/**
 * Emisión electrónica de un documento de venta. El folio del DTE es el que asigna el SII (o la
 * simulación), distinto del correlativo interno. Si una emisión falla o el SII la rechaza, se
 * puede volver a intentar: la fila se actualiza y el intento queda en la auditoría.
 */
export const emisionesDte = pgTable(
  'emisiones_dte',
  {
    id: serial('id').primaryKey(),
    empresaId: integer('empresa_id')
      .notNull()
      .references(() => empresas.id, { onDelete: 'cascade' }),
    documentoVentaId: integer('documento_venta_id')
      .notNull()
      .references(() => documentosVenta.id, { onDelete: 'restrict' }),
    proveedor: proveedorDteEnum('proveedor').notNull(),
    ambiente: ambienteDteEnum('ambiente').notNull(),
    tipoDte: smallint('tipo_dte').notNull(),
    folioDte: integer('folio_dte'),
    estado: estadoDteEnum('estado').notNull().default('pendiente'),
    trackId: varchar('track_id', { length: 40 }),
    mensaje: varchar('mensaje', { length: 1000 }),
    xmlDocumentoId: integer('xml_documento_id').references(() => documentos.id, { onDelete: 'set null' }),
    pdfDocumentoId: integer('pdf_documento_id').references(() => documentos.id, { onDelete: 'set null' }),
    emitidoPor: integer('emitido_por').references(() => usuarios.id, { onDelete: 'set null' }),
    creadoEn: timestamp('creado_en', { withTimezone: true }).notNull().defaultNow(),
    actualizadoEn: timestamp('actualizado_en', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex('emisiones_dte_documento_uq').on(t.documentoVentaId),
    uniqueIndex('emisiones_dte_folio_uq')
      .on(t.empresaId, t.ambiente, t.tipoDte, t.folioDte)
      .where(sql`${t.folioDte} is not null`),
  ],
);

// ─── Inventario ──────────────────────────────────────────────────────────────

export const bodegas = pgTable(
  'bodegas',
  {
    id: serial('id').primaryKey(),
    empresaId: integer('empresa_id')
      .notNull()
      .references(() => empresas.id, { onDelete: 'cascade' }),
    codigo: varchar('codigo', { length: 20 }).notNull(),
    nombre: varchar('nombre', { length: 120 }).notNull(),
    direccion: varchar('direccion', { length: 200 }),
    activa: boolean('activa').notNull().default(true),
    creadaEn: timestamp('creada_en', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex('bodegas_empresa_codigo_uq').on(t.empresaId, t.codigo)],
);

/** Cantidad de cada producto en cada bodega. Se actualiza junto con cada movimiento. */
export const existencias = pgTable(
  'existencias',
  {
    empresaId: integer('empresa_id')
      .notNull()
      .references(() => empresas.id, { onDelete: 'cascade' }),
    bodegaId: integer('bodega_id')
      .notNull()
      .references(() => bodegas.id, { onDelete: 'restrict' }),
    productoId: integer('producto_id')
      .notNull()
      .references(() => productos.id, { onDelete: 'restrict' }),
    cantidad: numeric('cantidad', { precision: 14, scale: 3, mode: 'number' }).notNull().default(0),
  },
  (t) => [primaryKey({ columns: [t.bodegaId, t.productoId] }), index('existencias_empresa_idx').on(t.empresaId, t.productoId)],
);

/**
 * Valorización de cada producto, sumando todas sus bodegas. El costo promedio ponderado
 * es valor / cantidad: cambia con cada entrada y no con las salidas.
 */
export const costosProducto = pgTable('costos_producto', {
  productoId: integer('producto_id')
    .primaryKey()
    .references(() => productos.id, { onDelete: 'restrict' }),
  empresaId: integer('empresa_id')
    .notNull()
    .references(() => empresas.id, { onDelete: 'cascade' }),
  cantidad: numeric('cantidad', { precision: 14, scale: 3, mode: 'number' }).notNull().default(0),
  /** Valor total en pesos de las existencias del producto. */
  valor: bigint('valor', { mode: 'number' }).notNull().default(0),
});

export const tipoMovimientoEnum = pgEnum('tipo_movimiento', TIPOS_MOVIMIENTO);

/**
 * Cada entrada o salida de mercadería. Cantidad y costo van con signo: positivos al entrar,
 * negativos al salir. Un movimiento no se edita ni se borra; se corrige con otro.
 */
export const movimientosInventario = pgTable(
  'movimientos_inventario',
  {
    id: serial('id').primaryKey(),
    empresaId: integer('empresa_id')
      .notNull()
      .references(() => empresas.id, { onDelete: 'cascade' }),
    fecha: date('fecha', { mode: 'string' }).notNull(),
    tipo: tipoMovimientoEnum('tipo').notNull(),
    bodegaId: integer('bodega_id')
      .notNull()
      .references(() => bodegas.id, { onDelete: 'restrict' }),
    productoId: integer('producto_id')
      .notNull()
      .references(() => productos.id, { onDelete: 'restrict' }),
    cantidad: numeric('cantidad', { precision: 14, scale: 3, mode: 'number' }).notNull(),
    /** Valor en pesos del movimiento, con el mismo signo que la cantidad. */
    costo: bigint('costo', { mode: 'number' }).notNull(),
    documentoVentaId: integer('documento_venta_id').references(() => documentosVenta.id, { onDelete: 'restrict' }),
    documentoCompraId: integer('documento_compra_id').references((): AnyPgColumn => documentosCompra.id, { onDelete: 'restrict' }),
    nota: varchar('nota', { length: 200 }),
    creadoPor: integer('creado_por').references(() => usuarios.id, { onDelete: 'set null' }),
    creadoEn: timestamp('creado_en', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index('movimientos_producto_idx').on(t.empresaId, t.productoId, t.fecha),
    index('movimientos_bodega_idx').on(t.empresaId, t.bodegaId, t.fecha),
    index('movimientos_documento_venta_idx').on(t.documentoVentaId),
    index('movimientos_documento_compra_idx').on(t.documentoCompraId),
  ],
);

// ─── Compras ─────────────────────────────────────────────────────────────────

export const tipoDocumentoCompraEnum = pgEnum('tipo_documento_compra', TIPOS_DOCUMENTO_COMPRA);
export const estadoDocumentoCompraEnum = pgEnum('estado_documento_compra', ESTADOS_DOCUMENTO_COMPRA);
export const medioPagoEnum = pgEnum('medio_pago', MEDIOS_PAGO);

/**
 * Facturas y notas de crédito recibidas de proveedores. El folio es el del proveedor; no se
 * puede registrar dos veces el mismo documento del mismo proveedor (salvo que el primero
 * esté anulado). Un documento registrado no se edita: se anula y se vuelve a registrar.
 */
export const documentosCompra = pgTable(
  'documentos_compra',
  {
    id: serial('id').primaryKey(),
    empresaId: integer('empresa_id')
      .notNull()
      .references(() => empresas.id, { onDelete: 'cascade' }),
    tipo: tipoDocumentoCompraEnum('tipo').notNull(),
    folio: bigint('folio', { mode: 'number' }).notNull(),
    estado: estadoDocumentoCompraEnum('estado').notNull().default('registrado'),
    fecha: date('fecha', { mode: 'string' }).notNull(),
    fechaVencimiento: date('fecha_vencimiento', { mode: 'string' }),
    terceroId: integer('tercero_id')
      .notNull()
      .references(() => terceros.id, { onDelete: 'restrict' }),
    proveedorRut: varchar('proveedor_rut', { length: 12 }).notNull(),
    proveedorRazonSocial: varchar('proveedor_razon_social', { length: 200 }).notNull(),
    neto: bigint('neto', { mode: 'number' }).notNull(),
    exento: bigint('exento', { mode: 'number' }).notNull(),
    iva: bigint('iva', { mode: 'number' }).notNull(),
    total: bigint('total', { mode: 'number' }).notNull(),
    referenciaId: integer('referencia_id').references((): AnyPgColumn => documentosCompra.id, { onDelete: 'restrict' }),
    /** Bodega a la que entró (o de la que salió) la mercadería. */
    bodegaId: integer('bodega_id').references(() => bodegas.id, { onDelete: 'restrict' }),
    motivo: varchar('motivo', { length: 200 }),
    observaciones: varchar('observaciones', { length: 1000 }),
    creadoPor: integer('creado_por').references(() => usuarios.id, { onDelete: 'set null' }),
    creadoEn: timestamp('creado_en', { withTimezone: true }).notNull().defaultNow(),
    anuladoPor: integer('anulado_por').references(() => usuarios.id, { onDelete: 'set null' }),
    anuladoEn: timestamp('anulado_en', { withTimezone: true }),
    motivoAnulacion: varchar('motivo_anulacion', { length: 200 }),
  },
  (t) => [
    uniqueIndex('documentos_compra_folio_uq')
      .on(t.empresaId, t.terceroId, t.tipo, t.folio)
      .where(sql`${t.estado} = 'registrado'`),
    index('documentos_compra_fecha_idx').on(t.empresaId, t.fecha),
    index('documentos_compra_tercero_idx').on(t.empresaId, t.terceroId),
    index('documentos_compra_referencia_idx').on(t.referenciaId),
  ],
);

export const documentoCompraLineas = pgTable(
  'documento_compra_lineas',
  {
    id: serial('id').primaryKey(),
    documentoId: integer('documento_id')
      .notNull()
      .references(() => documentosCompra.id, { onDelete: 'cascade' }),
    orden: integer('orden').notNull(),
    productoId: integer('producto_id').references(() => productos.id, { onDelete: 'set null' }),
    codigo: varchar('codigo', { length: 40 }),
    descripcion: varchar('descripcion', { length: 300 }).notNull(),
    cantidad: numeric('cantidad', { precision: 14, scale: 3, mode: 'number' }).notNull(),
    unidad: varchar('unidad', { length: 20 }).notNull(),
    /** Costo neto unitario que cobra el proveedor. */
    precioUnitario: bigint('precio_unitario', { mode: 'number' }).notNull(),
    descuento: bigint('descuento', { mode: 'number' }).notNull().default(0),
    exento: boolean('exento').notNull().default(false),
    monto: bigint('monto', { mode: 'number' }).notNull(),
  },
  (t) => [index('documento_compra_lineas_documento_idx').on(t.documentoId)],
);

/** Pagos a proveedores, cada uno aplicado a una factura de compra. */
export const pagosCompra = pgTable(
  'pagos_compra',
  {
    id: serial('id').primaryKey(),
    empresaId: integer('empresa_id')
      .notNull()
      .references(() => empresas.id, { onDelete: 'cascade' }),
    documentoId: integer('documento_id')
      .notNull()
      .references(() => documentosCompra.id, { onDelete: 'restrict' }),
    fecha: date('fecha', { mode: 'string' }).notNull(),
    monto: bigint('monto', { mode: 'number' }).notNull(),
    medio: medioPagoEnum('medio').notNull(),
    referencia: varchar('referencia', { length: 60 }),
    nota: varchar('nota', { length: 200 }),
    creadoPor: integer('creado_por').references(() => usuarios.id, { onDelete: 'set null' }),
    creadoEn: timestamp('creado_en', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index('pagos_compra_documento_idx').on(t.documentoId), index('pagos_compra_fecha_idx').on(t.empresaId, t.fecha)],
);

/** Cobros a clientes, cada uno aplicado a una factura de venta. Las boletas se consideran cobradas al emitirse. */
export const cobrosVenta = pgTable(
  'cobros_venta',
  {
    id: serial('id').primaryKey(),
    empresaId: integer('empresa_id')
      .notNull()
      .references(() => empresas.id, { onDelete: 'cascade' }),
    documentoId: integer('documento_id')
      .notNull()
      .references(() => documentosVenta.id, { onDelete: 'restrict' }),
    fecha: date('fecha', { mode: 'string' }).notNull(),
    monto: bigint('monto', { mode: 'number' }).notNull(),
    medio: medioPagoEnum('medio').notNull(),
    referencia: varchar('referencia', { length: 60 }),
    nota: varchar('nota', { length: 200 }),
    creadoPor: integer('creado_por').references(() => usuarios.id, { onDelete: 'set null' }),
    creadoEn: timestamp('creado_en', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index('cobros_venta_documento_idx').on(t.documentoId), index('cobros_venta_fecha_idx').on(t.empresaId, t.fecha)],
);

// ─── Contabilidad ────────────────────────────────────────────────────────────

export const origenAsientoEnum = pgEnum('origen_asiento', ORIGENES_ASIENTO);
export const estadoAsientoEnum = pgEnum('estado_asiento', ESTADOS_ASIENTO);

/**
 * Libro diario. El número es correlativo por empresa y año. Un asiento anulado conserva su
 * número y deja de sumar en los libros. Los asientos de centralización llevan una clave
 * ("ventas:2026-12") para que al volver a centralizar ese mes se reemplacen y no se dupliquen.
 */
export const asientos = pgTable(
  'asientos',
  {
    id: serial('id').primaryKey(),
    empresaId: integer('empresa_id')
      .notNull()
      .references(() => empresas.id, { onDelete: 'cascade' }),
    anio: integer('anio').notNull(),
    numero: integer('numero').notNull(),
    fecha: date('fecha', { mode: 'string' }).notNull(),
    glosa: varchar('glosa', { length: 200 }).notNull(),
    origen: origenAsientoEnum('origen').notNull(),
    estado: estadoAsientoEnum('estado').notNull().default('vigente'),
    centralizacion: varchar('centralizacion', { length: 40 }),
    creadoPor: integer('creado_por').references(() => usuarios.id, { onDelete: 'set null' }),
    creadoEn: timestamp('creado_en', { withTimezone: true }).notNull().defaultNow(),
    editadoPor: integer('editado_por').references(() => usuarios.id, { onDelete: 'set null' }),
    editadoEn: timestamp('editado_en', { withTimezone: true }),
    anuladoPor: integer('anulado_por').references(() => usuarios.id, { onDelete: 'set null' }),
    anuladoEn: timestamp('anulado_en', { withTimezone: true }),
    motivoAnulacion: varchar('motivo_anulacion', { length: 200 }),
  },
  (t) => [
    uniqueIndex('asientos_numero_uq').on(t.empresaId, t.anio, t.numero),
    uniqueIndex('asientos_centralizacion_uq')
      .on(t.empresaId, t.centralizacion)
      .where(sql`${t.estado} = 'vigente' and ${t.centralizacion} is not null`),
    index('asientos_fecha_idx').on(t.empresaId, t.fecha),
  ],
);

export const asientoLineas = pgTable(
  'asiento_lineas',
  {
    id: serial('id').primaryKey(),
    asientoId: integer('asiento_id')
      .notNull()
      .references(() => asientos.id, { onDelete: 'cascade' }),
    empresaId: integer('empresa_id')
      .notNull()
      .references(() => empresas.id, { onDelete: 'cascade' }),
    orden: integer('orden').notNull(),
    cuentaId: integer('cuenta_id')
      .notNull()
      .references(() => cuentas.id, { onDelete: 'restrict' }),
    debe: bigint('debe', { mode: 'number' }).notNull().default(0),
    haber: bigint('haber', { mode: 'number' }).notNull().default(0),
    detalle: varchar('detalle', { length: 200 }),
  },
  (t) => [index('asiento_lineas_asiento_idx').on(t.asientoId), index('asiento_lineas_cuenta_idx').on(t.empresaId, t.cuentaId)],
);

const cuentaIntegracion = (nombre: string) => integer(nombre).references(() => cuentas.id, { onDelete: 'restrict' });

/** Cuentas que usa la centralización de cada empresa. */
export const configuracionContable = pgTable('configuracion_contable', {
  empresaId: integer('empresa_id')
    .primaryKey()
    .references(() => empresas.id, { onDelete: 'cascade' }),
  clientes: cuentaIntegracion('cuenta_clientes'),
  ventas: cuentaIntegracion('cuenta_ventas'),
  ivaDebito: cuentaIntegracion('cuenta_iva_debito'),
  proveedores: cuentaIntegracion('cuenta_proveedores'),
  mercaderias: cuentaIntegracion('cuenta_mercaderias'),
  gastos: cuentaIntegracion('cuenta_gastos'),
  ivaCredito: cuentaIntegracion('cuenta_iva_credito'),
  costoVentas: cuentaIntegracion('cuenta_costo_ventas'),
  banco: cuentaIntegracion('cuenta_banco'),
  caja: cuentaIntegracion('cuenta_caja'),
  remuneraciones: cuentaIntegracion('cuenta_remuneraciones'),
  leyesSociales: cuentaIntegracion('cuenta_leyes_sociales'),
  remuneracionesPorPagar: cuentaIntegracion('cuenta_remuneraciones_por_pagar'),
  leyesSocialesPorPagar: cuentaIntegracion('cuenta_leyes_sociales_por_pagar'),
  impuestoUnico: cuentaIntegracion('cuenta_impuesto_unico'),
  anticiposRemuneraciones: cuentaIntegracion('cuenta_anticipos_remuneraciones'),
  actualizadoEn: timestamp('actualizado_en', { withTimezone: true }).notNull().defaultNow(),
});

// ─── Recursos humanos ────────────────────────────────────────────────────────

export const estadoTrabajadorEnum = pgEnum('estado_trabajador', ESTADOS_TRABAJADOR);
export const tipoContratoEnum = pgEnum('tipo_contrato', TIPOS_CONTRATO);
export const estadoContratoEnum = pgEnum('estado_contrato', ESTADOS_CONTRATO);
export const gratificacionEnum = pgEnum('gratificacion', GRATIFICACIONES);
export const estadoVacacionEnum = pgEnum('estado_vacacion', ESTADOS_VACACION);

/**
 * Ficha del trabajador. El RUT no se repite dentro de una empresa. usuario_id es su acceso
 * al portal del trabajador, si se lo dieron.
 */
export const trabajadores = pgTable(
  'trabajadores',
  {
    id: serial('id').primaryKey(),
    empresaId: integer('empresa_id')
      .notNull()
      .references(() => empresas.id, { onDelete: 'cascade' }),
    rut: varchar('rut', { length: 12 }).notNull(),
    nombres: varchar('nombres', { length: 120 }).notNull(),
    apellidoPaterno: varchar('apellido_paterno', { length: 80 }).notNull(),
    apellidoMaterno: varchar('apellido_materno', { length: 80 }),
    fechaNacimiento: date('fecha_nacimiento', { mode: 'string' }),
    sexo: varchar('sexo', { length: 1 }).$type<'F' | 'M'>(),
    nacionalidad: varchar('nacionalidad', { length: 60 }).notNull().default('Chilena'),
    estadoCivil: varchar('estado_civil', { length: 30 }),
    direccion: varchar('direccion', { length: 200 }),
    comuna: varchar('comuna', { length: 100 }),
    ciudad: varchar('ciudad', { length: 100 }),
    telefono: varchar('telefono', { length: 30 }),
    email: varchar('email', { length: 200 }),
    cargo: varchar('cargo', { length: 120 }),
    area: varchar('area', { length: 120 }),
    fechaIngreso: date('fecha_ingreso', { mode: 'string' }).notNull(),
    afp: varchar('afp', { length: 20 }).$type<Afp>(),
    salud: varchar('salud', { length: 10 }).$type<SistemaSalud>().notNull().default('fonasa'),
    isapre: varchar('isapre', { length: 80 }),
    banco: varchar('banco', { length: 80 }),
    tipoCuentaBanco: varchar('tipo_cuenta_banco', { length: 20 }).$type<TipoCuentaBanco>(),
    numeroCuentaBanco: varchar('numero_cuenta_banco', { length: 30 }),
    contactoEmergencia: varchar('contacto_emergencia', { length: 120 }),
    telefonoEmergencia: varchar('telefono_emergencia', { length: 30 }),
    /** Cargas familiares reconocidas, para la asignación familiar. */
    cargasFamiliares: integer('cargas_familiares').notNull().default(0),
    /** Valor del plan de isapre pactado, en UF; lo que pase del 7 % se descuenta como adicional. */
    planIsapreUf: numeric('plan_isapre_uf', { precision: 8, scale: 4, mode: 'number' }),
    /**
     * Días de vacaciones que se suman (o restan) a lo devengado: saldo que traía al empezar a
     * usar el sistema, feriado progresivo acreditado, etc.
     */
    vacacionesAjuste: numeric('vacaciones_ajuste', { precision: 6, scale: 2, mode: 'number' }).notNull().default(0),
    vacacionesAjusteNota: varchar('vacaciones_ajuste_nota', { length: 200 }),
    estado: estadoTrabajadorEnum('estado').notNull().default('activo'),
    fechaTermino: date('fecha_termino', { mode: 'string' }),
    motivoTermino: varchar('motivo_termino', { length: 200 }),
    /** Código de la causal de término (columna 1104 del LRE), ver CAUSALES_TERMINO. */
    causalTermino: smallint('causal_termino'),
    usuarioId: integer('usuario_id').references(() => usuarios.id, { onDelete: 'set null' }),
    creadoEn: timestamp('creado_en', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex('trabajadores_empresa_rut_uq').on(t.empresaId, t.rut),
    uniqueIndex('trabajadores_empresa_usuario_uq').on(t.empresaId, t.usuarioId),
  ],
);

/**
 * Contratos de trabajo. El PDF se genera desde estos datos como modelo; la versión firmada
 * se sube y queda enlazada en documento_firmado_id.
 */
export const contratos = pgTable(
  'contratos',
  {
    id: serial('id').primaryKey(),
    empresaId: integer('empresa_id')
      .notNull()
      .references(() => empresas.id, { onDelete: 'cascade' }),
    trabajadorId: integer('trabajador_id')
      .notNull()
      .references(() => trabajadores.id, { onDelete: 'restrict' }),
    tipo: tipoContratoEnum('tipo').notNull(),
    estado: estadoContratoEnum('estado').notNull().default('borrador'),
    fechaInicio: date('fecha_inicio', { mode: 'string' }).notNull(),
    fechaTermino: date('fecha_termino', { mode: 'string' }),
    cargo: varchar('cargo', { length: 120 }).notNull(),
    funciones: varchar('funciones', { length: 2000 }).notNull(),
    lugarTrabajo: varchar('lugar_trabajo', { length: 200 }).notNull(),
    jornadaHoras: numeric('jornada_horas', { precision: 4, scale: 1, mode: 'number' }).notNull(),
    distribucionJornada: varchar('distribucion_jornada', { length: 300 }).notNull(),
    sueldoBase: bigint('sueldo_base', { mode: 'number' }).notNull(),
    gratificacion: gratificacionEnum('gratificacion').notNull(),
    colacion: bigint('colacion', { mode: 'number' }).notNull().default(0),
    movilizacion: bigint('movilizacion', { mode: 'number' }).notNull().default(0),
    otrasClausulas: varchar('otras_clausulas', { length: 4000 }),
    documentoFirmadoId: integer('documento_firmado_id').references(() => documentos.id, { onDelete: 'set null' }),
    creadoPor: integer('creado_por').references(() => usuarios.id, { onDelete: 'set null' }),
    creadoEn: timestamp('creado_en', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index('contratos_trabajador_idx').on(t.empresaId, t.trabajadorId)],
);

/** Vacaciones: las pide el trabajador (o RR.HH. por él) y RR.HH. las aprueba o rechaza. */
export const vacaciones = pgTable(
  'vacaciones',
  {
    id: serial('id').primaryKey(),
    empresaId: integer('empresa_id')
      .notNull()
      .references(() => empresas.id, { onDelete: 'cascade' }),
    trabajadorId: integer('trabajador_id')
      .notNull()
      .references(() => trabajadores.id, { onDelete: 'restrict' }),
    desde: date('desde', { mode: 'string' }).notNull(),
    hasta: date('hasta', { mode: 'string' }).notNull(),
    /** Días hábiles que descuenta, calculados al pedirlas. */
    dias: numeric('dias', { precision: 6, scale: 2, mode: 'number' }).notNull(),
    estado: estadoVacacionEnum('estado').notNull().default('solicitada'),
    comentario: varchar('comentario', { length: 500 }),
    motivoResolucion: varchar('motivo_resolucion', { length: 300 }),
    solicitadaPor: integer('solicitada_por').references(() => usuarios.id, { onDelete: 'set null' }),
    solicitadaEn: timestamp('solicitada_en', { withTimezone: true }).notNull().defaultNow(),
    resueltaPor: integer('resuelta_por').references(() => usuarios.id, { onDelete: 'set null' }),
    resueltaEn: timestamp('resuelta_en', { withTimezone: true }),
  },
  (t) => [index('vacaciones_trabajador_idx').on(t.empresaId, t.trabajadorId, t.desde)],
);

// ─── Remuneraciones ──────────────────────────────────────────────────────────

/** Parámetros legales de cada mes (UF, UTM, topes, tasas), revisados contra Previred. */
export const parametrosRemuneracion = pgTable(
  'parametros_remuneracion',
  {
    empresaId: integer('empresa_id')
      .notNull()
      .references(() => empresas.id, { onDelete: 'cascade' }),
    periodo: varchar('periodo', { length: 7 }).notNull(),
    valores: jsonb('valores').$type<Parametros>().notNull(),
    actualizadoPor: integer('actualizado_por').references(() => usuarios.id, { onDelete: 'set null' }),
    actualizadoEn: timestamp('actualizado_en', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.empresaId, t.periodo] })],
);

export const estadoLiquidacionEnum = pgEnum('estado_liquidacion', ESTADOS_LIQUIDACION);

/**
 * Liquidaciones de sueldo. Guardan lo que se ingresó (días, horas extra, bonos, descuentos) y el
 * cálculo completo con los parámetros usados; al emitirse quedan fijas y su PDF pasa a los
 * documentos del trabajador.
 */
export const liquidaciones = pgTable(
  'liquidaciones',
  {
    id: serial('id').primaryKey(),
    empresaId: integer('empresa_id')
      .notNull()
      .references(() => empresas.id, { onDelete: 'cascade' }),
    trabajadorId: integer('trabajador_id')
      .notNull()
      .references(() => trabajadores.id, { onDelete: 'restrict' }),
    contratoId: integer('contrato_id')
      .notNull()
      .references(() => contratos.id, { onDelete: 'restrict' }),
    periodo: varchar('periodo', { length: 7 }).notNull(),
    estado: estadoLiquidacionEnum('estado').notNull().default('borrador'),
    diasTrabajados: integer('dias_trabajados').notNull(),
    horasExtra: numeric('horas_extra', { precision: 6, scale: 2, mode: 'number' }).notNull().default(0),
    bonos: jsonb('bonos').$type<{ nombre: string; monto: number; imponible: boolean }[]>().notNull().default([]),
    descuentos: jsonb('descuentos').$type<{ nombre: string; monto: number }[]>().notNull().default([]),
    parametros: jsonb('parametros').$type<Parametros>().notNull(),
    calculo: jsonb('calculo').$type<Calculo>().notNull(),
    // Totales sueltos, para el libro y la centralización.
    totalImponible: bigint('total_imponible', { mode: 'number' }).notNull(),
    totalHaberes: bigint('total_haberes', { mode: 'number' }).notNull(),
    asignacionFamiliar: bigint('asignacion_familiar', { mode: 'number' }).notNull(),
    cotizacionesTrabajador: bigint('cotizaciones_trabajador', { mode: 'number' }).notNull(),
    impuesto: bigint('impuesto', { mode: 'number' }).notNull(),
    otrosDescuentos: bigint('otros_descuentos', { mode: 'number' }).notNull(),
    liquido: bigint('liquido', { mode: 'number' }).notNull(),
    aportesEmpleador: bigint('aportes_empleador', { mode: 'number' }).notNull(),
    documentoId: integer('documento_id').references(() => documentos.id, { onDelete: 'set null' }),
    motivoAnulacion: varchar('motivo_anulacion', { length: 200 }),
    creadoPor: integer('creado_por').references(() => usuarios.id, { onDelete: 'set null' }),
    creadoEn: timestamp('creado_en', { withTimezone: true }).notNull().defaultNow(),
    emitidaPor: integer('emitida_por').references(() => usuarios.id, { onDelete: 'set null' }),
    emitidaEn: timestamp('emitida_en', { withTimezone: true }),
  },
  (t) => [
    uniqueIndex('liquidaciones_trabajador_periodo_uq')
      .on(t.empresaId, t.trabajadorId, t.periodo)
      .where(sql`${t.estado} <> 'anulada'`),
    index('liquidaciones_periodo_idx').on(t.empresaId, t.periodo),
  ],
);
