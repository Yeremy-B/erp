import { Router } from 'express';
import { and, asc, desc, eq, gte, ilike, lte, or, sql, type SQL } from 'drizzle-orm';
import { obtenerDb } from '../db/index.ts';
import { bodegas, costosProducto, existencias, movimientosInventario, productos } from '../db/schema.ts';
import { esDuplicado } from '../db/errores.ts';
import { requireRol } from '../middleware/auth.ts';
import { registrarAuditoria } from '../services/auditoria.ts';
import { crearXlsx, enviarXlsx, hoyEnChile } from '../services/excel.ts';
import { ErrorNegocio } from '../services/errores.ts';
import {
  aplicarMovimientos,
  bloquearInventario,
  bodegaPorDefecto,
  validarBodega,
  type ItemMovimiento,
} from '../services/inventario.ts';
import {
  leerImportacion,
  modoImportacion,
  recibirExcel,
  type DefinicionImportacion,
} from '../services/importacion.ts';
import { idDeRuta, validar } from '../validar.ts';
import { esFechaIso, hoyIso } from '../../shared/formato.ts';
import { parsearCantidad, parsearMonto, textoDeCelda } from '../../shared/celdas.ts';
import {
  NOMBRE_TIPO_MOVIMIENTO,
  aMilesimas,
  bodegaSchema,
  costoPromedio,
  proporcion,
  movimientoManualSchema,
} from '../../shared/inventario.ts';

/**
 * Inventario de la empresa activa. Todos los roles ven existencias y movimientos y registran
 * ajustes y traspasos; las bodegas las administra solo administración.
 */
export const rutasInventario = Router();

function texto(valor: unknown, max = 100): string | undefined {
  return typeof valor === 'string' && valor.trim() ? valor.trim().slice(0, max) : undefined;
}

function patronBusqueda(buscar: string) {
  return `%${buscar.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
}

// ─── Bodegas ───────────────────────────────────────────────────────────────

/** Lista de bodegas. Si la empresa aún no tiene ninguna, crea la bodega principal. */
rutasInventario.get('/bodegas', async (req, res) => {
  const db = obtenerDb();
  const [alguna] = await db.select({ id: bodegas.id }).from(bodegas).where(eq(bodegas.empresaId, req.empresaId!)).limit(1);
  if (!alguna) await db.transaction((tx) => bodegaPorDefecto(tx, req.empresaId!));
  const lista = await db
    .select()
    .from(bodegas)
    .where(eq(bodegas.empresaId, req.empresaId!))
    .orderBy(desc(bodegas.activa), asc(bodegas.codigo));
  res.json(lista);
});

rutasInventario.post('/bodegas', requireRol('administrador'), async (req, res) => {
  const datos = validar(bodegaSchema, req.body, res);
  if (!datos) return;
  try {
    const [bodega] = await obtenerDb()
      .insert(bodegas)
      .values({ empresaId: req.empresaId!, ...datos })
      .returning();
    res.status(201).json(bodega);
  } catch (e) {
    if (esDuplicado(e)) return res.status(409).json({ error: 'Ya existe una bodega con ese código', campo: 'codigo' });
    throw e;
  }
});

rutasInventario.put('/bodegas/:id', requireRol('administrador'), async (req, res) => {
  const id = idDeRuta(req.params.id);
  if (!id) return res.status(400).json({ error: 'Bodega no válida' });
  const datos = validar(bodegaSchema, req.body, res);
  if (!datos) return;
  const db = obtenerDb();
  if (!datos.activa) {
    // Una bodega con stock no se desactiva: primero hay que traspasar o dar de baja lo que tiene.
    const [conStock] = await db
      .select({ productoId: existencias.productoId })
      .from(existencias)
      .where(and(eq(existencias.bodegaId, id), eq(existencias.empresaId, req.empresaId!), sql`${existencias.cantidad} <> 0`))
      .limit(1);
    if (conStock) return res.status(409).json({ error: 'La bodega todavía tiene stock. Trasládalo a otra bodega antes de desactivarla.', campo: 'activa' });
  }
  try {
    const [bodega] = await db
      .update(bodegas)
      .set({ ...datos, direccion: datos.direccion ?? null })
      .where(and(eq(bodegas.id, id), eq(bodegas.empresaId, req.empresaId!)))
      .returning();
    if (!bodega) return res.status(404).json({ error: 'Bodega no encontrada' });
    res.json(bodega);
  } catch (e) {
    if (esDuplicado(e)) return res.status(409).json({ error: 'Ya existe una bodega con ese código', campo: 'codigo' });
    throw e;
  }
});

// ─── Existencias ───────────────────────────────────────────────────────────

/**
 * Stock por producto y bodega, valorizado al costo promedio. Con ?bodegaId muestra esa bodega;
 * sin ella, una fila por producto y bodega.
 */
async function consultarExistencias(empresaId: number, q: Record<string, unknown>) {
  const filtros: SQL[] = [eq(existencias.empresaId, empresaId)];
  const bodegaId = idDeRuta(q.bodegaId);
  if (bodegaId) filtros.push(eq(existencias.bodegaId, bodegaId));
  const buscar = texto(q.buscar);
  if (buscar) filtros.push(or(ilike(productos.codigo, patronBusqueda(buscar)), ilike(productos.nombre, patronBusqueda(buscar)))!);
  if (q.conStock !== '0') filtros.push(sql`${existencias.cantidad} <> 0`);
  const filas = await obtenerDb()
    .select({
      productoId: productos.id,
      codigo: productos.codigo,
      nombre: productos.nombre,
      unidad: productos.unidad,
      bodegaId: bodegas.id,
      bodega: bodegas.nombre,
      cantidad: existencias.cantidad,
      cantidadTotal: costosProducto.cantidad,
      valorTotal: costosProducto.valor,
    })
    .from(existencias)
    .innerJoin(productos, eq(productos.id, existencias.productoId))
    .innerJoin(bodegas, eq(bodegas.id, existencias.bodegaId))
    .leftJoin(costosProducto, eq(costosProducto.productoId, existencias.productoId))
    .where(and(...filtros))
    .orderBy(asc(productos.codigo), asc(bodegas.codigo))
    .limit(5000);
  return filas.map((f) => {
    const totalMil = Math.round(Number(f.cantidadTotal ?? 0) * 1000);
    const mil = Math.round(Number(f.cantidad) * 1000);
    const valorTotal = Number(f.valorTotal ?? 0);
    return {
      productoId: f.productoId,
      codigo: f.codigo,
      nombre: f.nombre,
      unidad: f.unidad,
      bodegaId: f.bodegaId,
      bodega: f.bodega,
      cantidad: Number(f.cantidad),
      costoPromedio: costoPromedio(totalMil / 1000, valorTotal),
      // El valor de una bodega es su parte del valor total del producto.
      valor: mil === totalMil ? valorTotal : totalMil === 0 ? 0 : proporcion(valorTotal, mil, totalMil),
    };
  });
}

rutasInventario.get('/existencias', async (req, res) => {
  res.json(await consultarExistencias(req.empresaId!, req.query));
});

rutasInventario.get('/existencias/exportar', async (req, res) => {
  const filas = await consultarExistencias(req.empresaId!, req.query);
  const columnas = [
    { titulo: 'Código', ancho: 14 },
    { titulo: 'Producto', ancho: 36 },
    { titulo: 'Unidad', ancho: 8 },
    { titulo: 'Bodega', ancho: 20 },
    { titulo: 'Cantidad', ancho: 12, formato: '#,##0.###' },
    { titulo: 'Costo promedio', ancho: 14, formato: '#,##0.##' },
    { titulo: 'Valor', ancho: 14, formato: '#,##0' },
  ];
  const datos = filas.map((f) => [f.codigo, f.nombre, f.unidad, f.bodega, f.cantidad, f.costoPromedio, f.valor]);
  enviarXlsx(res, `existencias-${hoyEnChile()}.xlsx`, await crearXlsx('Existencias', columnas, datos));
});

// ─── Movimientos ───────────────────────────────────────────────────────────

function filtrosMovimientos(empresaId: number, q: Record<string, unknown>): SQL[] | string {
  const filtros: SQL[] = [eq(movimientosInventario.empresaId, empresaId)];
  const bodegaId = idDeRuta(q.bodegaId);
  if (bodegaId) filtros.push(eq(movimientosInventario.bodegaId, bodegaId));
  const productoId = idDeRuta(q.productoId);
  if (productoId) filtros.push(eq(movimientosInventario.productoId, productoId));
  const desde = texto(q.desde);
  const hasta = texto(q.hasta);
  if (desde) {
    if (!esFechaIso(desde)) return 'La fecha desde no es válida';
    filtros.push(gte(movimientosInventario.fecha, desde));
  }
  if (hasta) {
    if (!esFechaIso(hasta)) return 'La fecha hasta no es válida';
    filtros.push(lte(movimientosInventario.fecha, hasta));
  }
  return filtros;
}

const columnasMovimiento = {
  id: movimientosInventario.id,
  fecha: movimientosInventario.fecha,
  tipo: movimientosInventario.tipo,
  bodegaId: movimientosInventario.bodegaId,
  bodega: bodegas.nombre,
  productoId: movimientosInventario.productoId,
  codigo: productos.codigo,
  producto: productos.nombre,
  unidad: productos.unidad,
  cantidad: movimientosInventario.cantidad,
  costo: movimientosInventario.costo,
  documentoVentaId: movimientosInventario.documentoVentaId,
  documentoCompraId: movimientosInventario.documentoCompraId,
  nota: movimientosInventario.nota,
};

rutasInventario.get('/movimientos', async (req, res) => {
  const filtros = filtrosMovimientos(req.empresaId!, req.query);
  if (typeof filtros === 'string') return res.status(400).json({ error: filtros });
  const lista = await obtenerDb()
    .select(columnasMovimiento)
    .from(movimientosInventario)
    .innerJoin(productos, eq(productos.id, movimientosInventario.productoId))
    .innerJoin(bodegas, eq(bodegas.id, movimientosInventario.bodegaId))
    .where(and(...filtros))
    .orderBy(desc(movimientosInventario.fecha), desc(movimientosInventario.id))
    .limit(1000);
  res.json(lista.map((m) => ({ ...m, nombreTipo: NOMBRE_TIPO_MOVIMIENTO[m.tipo] })));
});

/**
 * Kardex de un producto: sus movimientos en orden, con el saldo acumulado. Con ?bodegaId
 * el saldo es de esa bodega; sin ella, de todas.
 */
rutasInventario.get('/kardex/:productoId', async (req, res) => {
  const productoId = idDeRuta(req.params.productoId);
  if (!productoId) return res.status(400).json({ error: 'Producto no válido' });
  const db = obtenerDb();
  const [producto] = await db
    .select({ id: productos.id, codigo: productos.codigo, nombre: productos.nombre, unidad: productos.unidad, tipo: productos.tipo })
    .from(productos)
    .where(and(eq(productos.id, productoId), eq(productos.empresaId, req.empresaId!)));
  if (!producto) return res.status(404).json({ error: 'Producto no encontrado' });
  const filtros = filtrosMovimientos(req.empresaId!, { ...req.query, productoId: String(productoId), desde: undefined, hasta: undefined });
  if (typeof filtros === 'string') return res.status(400).json({ error: filtros });
  const lista = await db
    .select(columnasMovimiento)
    .from(movimientosInventario)
    .innerJoin(productos, eq(productos.id, movimientosInventario.productoId))
    .innerJoin(bodegas, eq(bodegas.id, movimientosInventario.bodegaId))
    .where(and(...filtros))
    .orderBy(asc(movimientosInventario.id))
    .limit(20000);
  let saldoMil = 0;
  let valor = 0;
  const movimientos = lista.map((m) => {
    saldoMil += Math.round(Number(m.cantidad) * 1000);
    valor += Number(m.costo);
    return { ...m, nombreTipo: NOMBRE_TIPO_MOVIMIENTO[m.tipo], saldo: saldoMil / 1000, saldoValor: valor };
  });
  res.json({ producto, movimientos });
});

rutasInventario.post('/movimientos', async (req, res) => {
  const datos = validar(movimientoManualSchema, req.body, res);
  if (!datos) return;
  const empresaId = req.empresaId!;
  try {
    const cantidad = await obtenerDb().transaction(async (tx) => {
      await bloquearInventario(tx, empresaId);
      await validarBodega(tx, empresaId, datos.bodegaId);
      if (datos.tipo === 'traspaso') await validarBodega(tx, empresaId, datos.bodegaDestinoId!, 'bodegaDestinoId');
      const nota = datos.nota ?? null;
      let total = 0;
      for (const l of datos.lineas) {
        const mil = aMilesimas(l.cantidad);
        if (datos.tipo === 'entrada') {
          await aplicarMovimientos(tx, empresaId, req.usuarioId!, datos.fecha, [
            { tipo: 'entrada', bodegaId: datos.bodegaId, productoId: l.productoId, milesimas: mil, costoUnitario: l.costoUnitario, nota },
          ]);
        } else if (datos.tipo === 'salida') {
          await aplicarMovimientos(tx, empresaId, req.usuarioId!, datos.fecha, [
            { tipo: 'salida', bodegaId: datos.bodegaId, productoId: l.productoId, milesimas: -mil, nota },
          ]);
        } else {
          // Un traspaso sale de una bodega y entra a otra con el mismo valor: el costo promedio no cambia.
          const [costo] = await aplicarMovimientos(tx, empresaId, req.usuarioId!, datos.fecha, [
            { tipo: 'traspaso_salida', bodegaId: datos.bodegaId, productoId: l.productoId, milesimas: -mil, nota },
          ]);
          await aplicarMovimientos(tx, empresaId, req.usuarioId!, datos.fecha, [
            { tipo: 'traspaso_entrada', bodegaId: datos.bodegaDestinoId!, productoId: l.productoId, milesimas: mil, costoTotal: -costo!, nota },
          ]);
        }
        total++;
      }
      await registrarAuditoria(
        {
          empresaId,
          usuarioId: req.usuarioId,
          accion: datos.tipo,
          entidad: 'inventario',
          detalle: { bodegaId: datos.bodegaId, bodegaDestinoId: datos.bodegaDestinoId ?? null, lineas: datos.lineas.length },
        },
        tx,
      );
      return total;
    });
    res.status(201).json({ lineas: cantidad });
  } catch (e) {
    if (e instanceof ErrorNegocio) return res.status(e.estado).json({ error: e.message, campo: e.campo });
    throw e;
  }
});

// ─── Inventario inicial desde Excel ────────────────────────────────────────

type CampoInicial = 'bodega' | 'codigo' | 'cantidad' | 'costo';
interface FilaInicial {
  bodega: string;
  codigo: string;
  cantidad: number;
  costo: number;
}

const importacionInicial: DefinicionImportacion<CampoInicial, FilaInicial> = {
  campos: {
    bodega: { titulos: ['bodega', 'codigo bodega', 'cod bodega', 'almacen'], obligatorio: false },
    codigo: { titulos: ['codigo', 'codigo producto', 'cod', 'cod.', 'sku', 'producto'], obligatorio: true },
    cantidad: { titulos: ['cantidad', 'stock', 'existencia', 'saldo'], obligatorio: true },
    costo: { titulos: ['costo unitario', 'costo', 'costo unit', 'valor unitario', 'precio costo'], obligatorio: true },
  },
  leerFila(celda) {
    const codigo = textoDeCelda(celda('codigo'));
    if (!codigo) return { error: 'Falta el código del producto' };
    const cantidad = parsearCantidad(celda('cantidad'));
    if (cantidad === null) return { error: `La cantidad de ${codigo} no es válida (mayor que cero y hasta 3 decimales)` };
    const costo = parsearMonto(celda('costo'));
    if (costo === null) return { error: `El costo de ${codigo} no es válido (pesos enteros)` };
    return { dato: { bodega: textoDeCelda(celda('bodega')).toUpperCase(), codigo, cantidad, costo } };
  },
  clave: (d) => `${d.bodega || '(principal)'} / ${d.codigo}`,
  nombreClave: 'El producto',
};

rutasInventario.get('/inventario-inicial/plantilla', async (_req, res) => {
  const columnas = [
    { titulo: 'Bodega', ancho: 14 },
    { titulo: 'Código', ancho: 16 },
    { titulo: 'Cantidad', ancho: 12 },
    { titulo: 'Costo unitario', ancho: 16, formato: '#,##0' },
  ];
  const filas = [['PRINCIPAL', 'P-001', 10, 2500]];
  enviarXlsx(res, 'plantilla-inventario-inicial.xlsx', await crearXlsx('Inventario inicial', columnas, filas));
});

/**
 * Carga el stock de partida. Cada fila es una entrada al costo indicado, en la bodega
 * por su código (si falta, la bodega principal). Revisa primero y guarda todo o nada.
 */
rutasInventario.post('/inventario-inicial/importar', recibirExcel, async (req, res) => {
  const lectura = await leerImportacion(req.file!.buffer, importacionInicial);
  if (!lectura.ok) return res.status(400).json({ error: lectura.error });
  const modo = modoImportacion(req);
  const empresaId = req.empresaId!;
  const fecha = esFechaIso(String(req.query.fecha ?? '')) ? String(req.query.fecha) : hoyIso();
  const errores = [...lectura.errores];

  const resultado = await obtenerDb().transaction(async (tx) => {
    await bloquearInventario(tx, empresaId);
    const listaBodegas = await tx.select().from(bodegas).where(eq(bodegas.empresaId, empresaId));
    const porCodigoBodega = new Map(listaBodegas.map((b) => [b.codigo, b]));
    const listaProductos = await tx
      .select({ id: productos.id, codigo: productos.codigo, tipo: productos.tipo })
      .from(productos)
      .where(eq(productos.empresaId, empresaId));
    const porCodigo = new Map(listaProductos.map((p) => [p.codigo, p]));

    // El inventario inicial se carga una vez por producto y bodega; después se usan ajustes.
    const conMovimientos = new Set(
      (
        await tx
          .selectDistinct({ bodegaId: movimientosInventario.bodegaId, productoId: movimientosInventario.productoId })
          .from(movimientosInventario)
          .where(eq(movimientosInventario.empresaId, empresaId))
      ).map((m) => `${m.bodegaId}/${m.productoId}`),
    );
    const principal = porCodigoBodega.get('PRINCIPAL') ?? listaBodegas.filter((b) => b.activa).sort((a, b) => a.id - b.id)[0];

    const items: ItemMovimiento[] = [];
    let necesitaPrincipal = false;
    for (const { fila, dato } of lectura.filas) {
      const producto = porCodigo.get(dato.codigo);
      if (!producto) {
        errores.push({ fila, error: `No existe el producto ${dato.codigo}. Créalo en Productos y servicios.` });
        continue;
      }
      if (producto.tipo !== 'producto') {
        errores.push({ fila, error: `${dato.codigo} es un servicio y no lleva stock` });
        continue;
      }
      let bodegaId = 0;
      if (dato.bodega) {
        const bodega = porCodigoBodega.get(dato.bodega);
        if (!bodega) {
          errores.push({ fila, error: `No existe la bodega ${dato.bodega}` });
          continue;
        }
        if (!bodega.activa) {
          errores.push({ fila, error: `La bodega ${dato.bodega} está inactiva` });
          continue;
        }
        bodegaId = bodega.id;
      } else if (principal) {
        bodegaId = principal.id;
      } else {
        necesitaPrincipal = true;
      }
      if (bodegaId && conMovimientos.has(`${bodegaId}/${producto.id}`)) {
        errores.push({ fila, error: `${dato.codigo} ya tiene movimientos en esa bodega. Para cambiar su stock usa un ajuste de entrada o salida.` });
        continue;
      }
      items.push({ tipo: 'inventario_inicial', bodegaId, productoId: producto.id, milesimas: aMilesimas(dato.cantidad), costoUnitario: dato.costo });
    }

    const guardar = modo === 'guardar' && errores.length === 0;
    if (guardar) {
      if (necesitaPrincipal) {
        const nueva = await bodegaPorDefecto(tx, empresaId);
        for (const i of items) if (!i.bodegaId) i.bodegaId = nueva;
      }
      await aplicarMovimientos(tx, empresaId, req.usuarioId!, fecha, items.map((i) => ({ ...i, nota: 'Inventario inicial desde Excel' })));
      await registrarAuditoria(
        {
          empresaId,
          usuarioId: req.usuarioId,
          accion: 'importar',
          entidad: 'inventario_inicial',
          detalle: { archivo: Buffer.from(req.file!.originalname, 'latin1').toString('utf8'), filas: items.length },
        },
        tx,
      );
    }
    return { nuevas: items.length, actualizadas: 0, sinCambios: 0, guardado: guardar };
  });

  res.status(modo === 'guardar' && !resultado.guardado ? 422 : 200).json({
    ...resultado,
    filas: lectura.filas.length,
    errores: errores.slice(0, 51),
    columnas: lectura.columnas,
  });
});
