import { Router } from 'express';
import { and, eq, ilike, or, sql, type SQL } from 'drizzle-orm';
import { obtenerDb } from '../db/index.ts';
import { productos } from '../db/schema.ts';
import { esDuplicado } from '../db/errores.ts';
import { registrarAuditoria } from '../services/auditoria.ts';
import { crearXlsx, enviarXlsx, hoyEnChile } from '../services/excel.ts';
import {
  leerImportacion,
  modoImportacion,
  primerError,
  recibirExcel,
  type DefinicionImportacion,
} from '../services/importacion.ts';
import { idDeRuta, validar } from '../validar.ts';
import { parsearMonto, parsearSiNo, textoDeCelda } from '../../shared/celdas.ts';
import { NOMBRE_TIPO_PRODUCTO, parsearTipoProducto, productoSchema, type ProductoNuevo } from '../../shared/maestros.ts';

/** Productos y servicios de la empresa activa. Todos los roles los ven y los mantienen. */
export const rutasProductos = Router();

const columnas = {
  id: productos.id,
  codigo: productos.codigo,
  nombre: productos.nombre,
  tipo: productos.tipo,
  unidad: productos.unidad,
  precioNeto: productos.precioNeto,
  exento: productos.exento,
  activo: productos.activo,
};

async function listar(empresaId: number, buscar?: string) {
  const filtros: (SQL | undefined)[] = [eq(productos.empresaId, empresaId)];
  if (buscar) {
    const patron = `%${buscar.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
    filtros.push(or(ilike(productos.codigo, patron), ilike(productos.nombre, patron)));
  }
  return obtenerDb()
    .select(columnas)
    .from(productos)
    .where(and(...filtros))
    .orderBy(productos.nombre)
    .limit(5000);
}

rutasProductos.get('/', async (req, res) => {
  const buscar = typeof req.query.buscar === 'string' ? req.query.buscar.trim().slice(0, 100) : undefined;
  res.json(await listar(req.empresaId!, buscar || undefined));
});

// ─── Excel ───────────────────────────────────────────────────────────────────

const COLUMNAS_EXCEL = [
  { titulo: 'Código', ancho: 14 },
  { titulo: 'Nombre', ancho: 40 },
  { titulo: 'Tipo', ancho: 12 },
  { titulo: 'Unidad', ancho: 10 },
  { titulo: 'Precio neto', ancho: 14, formato: '#,##0' },
  { titulo: 'Exento', ancho: 9 },
  { titulo: 'Activo', ancho: 9 },
];

rutasProductos.get('/plantilla', async (_req, res) => {
  const ejemplo = [
    ['P-001', 'Resma de papel carta', 'Producto', 'UN', 3990, 'No', 'Sí'],
    ['S-001', 'Asesoría contable mensual', 'Servicio', 'MES', 150000, 'No', 'Sí'],
  ];
  enviarXlsx(res, 'plantilla-productos.xlsx', await crearXlsx('Productos', COLUMNAS_EXCEL, ejemplo));
});

rutasProductos.get('/exportar', async (req, res) => {
  const filas = (await listar(req.empresaId!)).map((p) => [
    p.codigo,
    p.nombre,
    NOMBRE_TIPO_PRODUCTO[p.tipo],
    p.unidad,
    p.precioNeto,
    p.exento ? 'Sí' : 'No',
    p.activo ? 'Sí' : 'No',
  ]);
  enviarXlsx(res, `productos-${hoyEnChile()}.xlsx`, await crearXlsx('Productos', COLUMNAS_EXCEL, filas));
});

type CampoProducto = 'codigo' | 'nombre' | 'tipo' | 'unidad' | 'precioNeto' | 'exento' | 'activo';

const importacionProductos: DefinicionImportacion<CampoProducto, ProductoNuevo> = {
  campos: {
    codigo: { titulos: ['codigo', 'cod', 'cod.', 'sku', 'codigo producto'], obligatorio: true },
    nombre: { titulos: ['nombre', 'descripcion', 'producto', 'detalle'], obligatorio: true },
    tipo: { titulos: ['tipo'], obligatorio: false },
    unidad: { titulos: ['unidad', 'unidad de medida', 'u. medida', 'um'], obligatorio: false },
    precioNeto: { titulos: ['precio neto', 'precio', 'precio unitario', 'valor neto', 'neto'], obligatorio: false },
    exento: { titulos: ['exento', 'exenta', 'exento de iva'], obligatorio: false },
    activo: { titulos: ['activo', 'vigente'], obligatorio: false },
  },
  leerFila(celda) {
    const tipo = parsearTipoProducto(celda('tipo'));
    if (!tipo) return { error: 'En Tipo escribe Producto o Servicio' };
    const precio = parsearMonto(celda('precioNeto'));
    if (precio === null) return { error: 'El precio neto va en pesos enteros, sin decimales' };
    const exento = parsearSiNo(celda('exento'), false);
    const activo = parsearSiNo(celda('activo'), true);
    if (exento === null || activo === null) return { error: 'En Exento y Activo escribe Sí o No' };
    const r = productoSchema.safeParse({
      codigo: textoDeCelda(celda('codigo')),
      nombre: textoDeCelda(celda('nombre')),
      tipo,
      unidad: textoDeCelda(celda('unidad')).toUpperCase() || 'UN',
      precioNeto: precio,
      exento,
      activo,
    });
    if (!r.success) return { error: primerError(r.error.issues) };
    return { dato: r.data };
  },
  clave: (d) => d.codigo,
  nombreClave: 'El código',
};

/** Importa productos desde Excel por código: agrega los nuevos y actualiza los que ya existen. */
rutasProductos.post('/importar', recibirExcel, async (req, res) => {
  const lectura = await leerImportacion(req.file!.buffer, importacionProductos);
  if (!lectura.ok) return res.status(400).json({ error: lectura.error });
  const modo = modoImportacion(req);
  const empresaId = req.empresaId!;

  const resultado = await obtenerDb().transaction(async (tx) => {
    await tx.execute(sql`select pg_advisory_xact_lock(2003, ${empresaId})`);
    const existentes = new Map(
      (await tx.select(columnas).from(productos).where(eq(productos.empresaId, empresaId))).map((p) => [p.codigo, p]),
    );
    let nuevas = 0;
    let actualizadas = 0;
    let sinCambios = 0;
    const cambios: (() => Promise<unknown>)[] = [];
    const traeColumna = (c: CampoProducto) => lectura.columnas.includes(c);

    for (const { dato } of lectura.filas) {
      const actual = existentes.get(dato.codigo);
      if (!actual) {
        nuevas++;
        cambios.push(() => tx.insert(productos).values({ empresaId, ...dato }));
        continue;
      }
      const nuevo = {
        nombre: dato.nombre,
        tipo: traeColumna('tipo') ? dato.tipo : actual.tipo,
        unidad: traeColumna('unidad') ? dato.unidad : actual.unidad,
        precioNeto: traeColumna('precioNeto') ? dato.precioNeto : actual.precioNeto,
        exento: traeColumna('exento') ? dato.exento : actual.exento,
        activo: traeColumna('activo') ? dato.activo : actual.activo,
      };
      const igual = (Object.keys(nuevo) as (keyof typeof nuevo)[]).every((k) => nuevo[k] === actual[k]);
      if (igual) {
        sinCambios++;
        continue;
      }
      actualizadas++;
      cambios.push(() => tx.update(productos).set(nuevo).where(eq(productos.id, actual.id)));
    }

    const guardar = modo === 'guardar' && lectura.errores.length === 0;
    if (guardar) {
      for (const cambio of cambios) await cambio();
      await registrarAuditoria(
        {
          empresaId,
          usuarioId: req.usuarioId,
          accion: 'importar',
          entidad: 'productos',
          detalle: { archivo: Buffer.from(req.file!.originalname, 'latin1').toString('utf8'), nuevas, actualizadas },
        },
        tx,
      );
    }
    return { nuevas, actualizadas, sinCambios, guardado: guardar };
  });

  res.status(modo === 'guardar' && !resultado.guardado ? 422 : 200).json({
    ...resultado,
    filas: lectura.filas.length,
    errores: lectura.errores,
    columnas: lectura.columnas,
  });
});

// ─── Ficha ───────────────────────────────────────────────────────────────────

rutasProductos.post('/', async (req, res) => {
  const datos = validar(productoSchema, req.body, res);
  if (!datos) return;
  try {
    const [producto] = await obtenerDb()
      .insert(productos)
      .values({ empresaId: req.empresaId!, ...datos })
      .returning(columnas);
    await registrarAuditoria({
      empresaId: req.empresaId,
      usuarioId: req.usuarioId,
      accion: 'crear',
      entidad: 'producto',
      entidadId: producto!.id,
      detalle: { codigo: datos.codigo, nombre: datos.nombre },
    });
    res.status(201).json(producto);
  } catch (e) {
    if (esDuplicado(e)) return res.status(409).json({ error: `Ya existe un producto con el código ${datos.codigo}`, campo: 'codigo' });
    throw e;
  }
});

rutasProductos.put('/:id', async (req, res) => {
  const id = idDeRuta(req.params.id);
  if (!id) return res.status(400).json({ error: 'Producto no válido' });
  const datos = validar(productoSchema, req.body, res);
  if (!datos) return;
  try {
    const [producto] = await obtenerDb()
      .update(productos)
      .set(datos)
      .where(and(eq(productos.id, id), eq(productos.empresaId, req.empresaId!)))
      .returning(columnas);
    if (!producto) return res.status(404).json({ error: 'Producto no encontrado' });
    await registrarAuditoria({
      empresaId: req.empresaId,
      usuarioId: req.usuarioId,
      accion: 'editar',
      entidad: 'producto',
      entidadId: id,
      detalle: { codigo: datos.codigo, nombre: datos.nombre, precioNeto: datos.precioNeto },
    });
    res.json(producto);
  } catch (e) {
    if (esDuplicado(e)) return res.status(409).json({ error: `Ya existe un producto con el código ${datos.codigo}`, campo: 'codigo' });
    throw e;
  }
});
