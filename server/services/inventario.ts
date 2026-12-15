import { and, asc, eq, inArray, sql } from 'drizzle-orm';
import type { Db } from '../db/index.ts';
import { bodegas, costosProducto, existencias, movimientosInventario, productos } from '../db/schema.ts';
import { ErrorNegocio } from './errores.ts';
import { formatearCantidad } from '../../shared/formato.ts';
import { costoDeSalida, valorDeCantidad, type TipoMovimiento } from '../../shared/inventario.ts';

type Tx = Parameters<Parameters<Db['transaction']>[0]>[0];

/** Un movimiento por aplicar. La cantidad va en milésimas, positiva al entrar y negativa al salir. */
export interface ItemMovimiento {
  tipo: TipoMovimiento;
  bodegaId: number;
  productoId: number;
  milesimas: number;
  /** Solo entradas: costo unitario en pesos. Si falta, entra al costo promedio actual. */
  costoUnitario?: number | null;
  /**
   * Valor exacto en pesos (traspasos, devoluciones y anulaciones). En una entrada gana sobre
   * costoUnitario; en una salida reemplaza al costo promedio, sin pasar del valor que queda.
   */
  costoTotal?: number;
  documentoVentaId?: number | null;
  documentoCompraId?: number | null;
  nota?: string | null;
}

const aMil = (cantidad: number | string) => Math.round(Number(cantidad) * 1000);

/**
 * Un solo cambio de inventario a la vez por empresa, así el stock y el costo promedio
 * no se pisan entre dos usuarios. Va dentro de la misma transacción del documento.
 */
export async function bloquearInventario(tx: Tx, empresaId: number): Promise<void> {
  await tx.execute(sql`select pg_advisory_xact_lock(3002, ${empresaId})`);
}

/** Primera bodega activa de la empresa. Si no hay ninguna, crea la bodega principal. */
export async function bodegaPorDefecto(tx: Tx, empresaId: number): Promise<number> {
  const [bodega] = await tx
    .select({ id: bodegas.id })
    .from(bodegas)
    .where(and(eq(bodegas.empresaId, empresaId), eq(bodegas.activa, true)))
    .orderBy(asc(bodegas.id))
    .limit(1);
  if (bodega) return bodega.id;
  const [creada] = await tx
    .insert(bodegas)
    .values({ empresaId, codigo: 'PRINCIPAL', nombre: 'Bodega principal' })
    .onConflictDoNothing()
    .returning({ id: bodegas.id });
  if (creada) return creada.id;
  // Existe pero estaba inactiva: se vuelve a usar.
  const [existente] = await tx
    .update(bodegas)
    .set({ activa: true })
    .where(and(eq(bodegas.empresaId, empresaId), eq(bodegas.codigo, 'PRINCIPAL')))
    .returning({ id: bodegas.id });
  return existente!.id;
}

/** Bodega de la empresa, o error. Para entradas y salidas nuevas debe estar activa. */
export async function validarBodega(tx: Tx | Db, empresaId: number, bodegaId: number, campo = 'bodegaId') {
  const [bodega] = await tx
    .select()
    .from(bodegas)
    .where(and(eq(bodegas.id, bodegaId), eq(bodegas.empresaId, empresaId)));
  if (!bodega) throw new ErrorNegocio('La bodega no existe', 400, campo);
  if (!bodega.activa) throw new ErrorNegocio(`La bodega ${bodega.nombre} está inactiva`, 400, campo);
  return bodega;
}

/** Productos de la empresa que llevan stock, por id. Los servicios no se mueven en inventario. */
export async function productosConStock(tx: Tx | Db, empresaId: number, ids: number[]) {
  const unicos = [...new Set(ids)];
  if (unicos.length === 0) return new Map<number, { id: number; codigo: string; nombre: string; tipo: string }>();
  const filas = await tx
    .select({ id: productos.id, codigo: productos.codigo, nombre: productos.nombre, tipo: productos.tipo })
    .from(productos)
    .where(and(eq(productos.empresaId, empresaId), inArray(productos.id, unicos)));
  return new Map(filas.map((p) => [p.id, p]));
}

/**
 * Aplica movimientos en orden: valida el stock de cada bodega, actualiza existencias y costo
 * promedio, y guarda cada movimiento. Devuelve el costo (con signo) de cada uno.
 * Debe llamarse con el inventario bloqueado (bloquearInventario).
 */
export async function aplicarMovimientos(
  tx: Tx,
  empresaId: number,
  usuarioId: number | null,
  fecha: string,
  items: ItemMovimiento[],
): Promise<number[]> {
  const costos: number[] = [];
  const nombres = await productosConStock(
    tx,
    empresaId,
    items.map((i) => i.productoId),
  );
  for (const item of items) {
    const producto = nombres.get(item.productoId);
    if (!producto) throw new ErrorNegocio('Uno de los productos no existe', 400, 'lineas');
    if (producto.tipo !== 'producto') {
      throw new ErrorNegocio(`${producto.codigo} es un servicio y no lleva stock`, 400, 'lineas');
    }
    if (!Number.isSafeInteger(item.milesimas) || item.milesimas === 0) throw new Error('Cantidad de movimiento no válida');

    const [valorizacion] = await tx.select().from(costosProducto).where(eq(costosProducto.productoId, item.productoId));
    const totalMil = valorizacion ? aMil(valorizacion.cantidad) : 0;
    const valorTotal = valorizacion?.valor ?? 0;
    const [existencia] = await tx
      .select({ cantidad: existencias.cantidad })
      .from(existencias)
      .where(and(eq(existencias.bodegaId, item.bodegaId), eq(existencias.productoId, item.productoId)));
    const enBodegaMil = existencia ? aMil(existencia.cantidad) : 0;

    let costo: number;
    if (item.milesimas > 0) {
      if (item.costoTotal !== undefined) costo = item.costoTotal;
      else if (item.costoUnitario != null) costo = valorDeCantidad(item.milesimas, item.costoUnitario);
      else costo = totalMil > 0 ? costoDeSalida(item.milesimas, totalMil, valorTotal) : 0;
    } else {
      const saleMil = -item.milesimas;
      if (saleMil > enBodegaMil) {
        const [bodega] = await tx.select({ nombre: bodegas.nombre }).from(bodegas).where(eq(bodegas.id, item.bodegaId));
        throw new ErrorNegocio(
          `No hay stock suficiente de ${producto.codigo} ${producto.nombre} en ${bodega?.nombre ?? 'la bodega'}: hay ${formatearCantidad(enBodegaMil / 1000)} y se necesitan ${formatearCantidad(saleMil / 1000)}.`,
          409,
          'lineas',
        );
      }
      if (item.costoTotal !== undefined) {
        // Si sale todo, sale el valor completo; si no, el pedido sin pasar de lo que hay.
        costo = -(saleMil >= totalMil ? valorTotal : Math.min(Math.max(item.costoTotal, 0), valorTotal));
      } else {
        costo = -costoDeSalida(saleMil, totalMil, valorTotal);
      }
    }

    const nuevoEnBodega = (enBodegaMil + item.milesimas) / 1000;
    await tx
      .insert(existencias)
      .values({ empresaId, bodegaId: item.bodegaId, productoId: item.productoId, cantidad: nuevoEnBodega })
      .onConflictDoUpdate({ target: [existencias.bodegaId, existencias.productoId], set: { cantidad: nuevoEnBodega } });

    const nuevoTotalMil = totalMil + item.milesimas;
    // Si el producto queda sin stock, su valor vuelve a cero aunque el redondeo haya dejado pesos.
    const nuevoValor = nuevoTotalMil === 0 ? 0 : valorTotal + costo;
    await tx
      .insert(costosProducto)
      .values({ productoId: item.productoId, empresaId, cantidad: nuevoTotalMil / 1000, valor: nuevoValor })
      .onConflictDoUpdate({ target: costosProducto.productoId, set: { cantidad: nuevoTotalMil / 1000, valor: nuevoValor } });

    await tx.insert(movimientosInventario).values({
      empresaId,
      fecha,
      tipo: item.tipo,
      bodegaId: item.bodegaId,
      productoId: item.productoId,
      cantidad: item.milesimas / 1000,
      costo,
      documentoVentaId: item.documentoVentaId ?? null,
      documentoCompraId: item.documentoCompraId ?? null,
      nota: item.nota ?? null,
      creadoPor: usuarioId,
    });
    costos.push(costo);
  }
  return costos;
}

/**
 * Lo que salió de bodega con un documento de venta, menos lo ya devuelto con notas de crédito,
 * por producto: cantidad en milésimas y costo en pesos (positivos).
 */
export async function pendienteDeDevolver(tx: Tx, documentoId: number, notasCreditoIds: number[]) {
  const ids = [documentoId, ...notasCreditoIds];
  const filas = await tx
    .select({
      productoId: movimientosInventario.productoId,
      cantidad: sql<string>`sum(${movimientosInventario.cantidad})`,
      costo: sql<string>`sum(${movimientosInventario.costo})`,
    })
    .from(movimientosInventario)
    .where(inArray(movimientosInventario.documentoVentaId, ids))
    .groupBy(movimientosInventario.productoId);
  const vendido = await tx
    .select({
      productoId: movimientosInventario.productoId,
      cantidad: sql<string>`sum(${movimientosInventario.cantidad})`,
      costo: sql<string>`sum(${movimientosInventario.costo})`,
    })
    .from(movimientosInventario)
    .where(eq(movimientosInventario.documentoVentaId, documentoId))
    .groupBy(movimientosInventario.productoId);
  const resultado = new Map<number, { pendienteMil: number; pendienteCosto: number }>();
  for (const v of vendido) {
    const neto = filas.find((f) => f.productoId === v.productoId);
    resultado.set(v.productoId, {
      // Las ventas van en negativo y las devoluciones en positivo: lo pendiente es lo que sigue afuera.
      pendienteMil: -aMil(neto?.cantidad ?? '0'),
      pendienteCosto: -Number(neto?.costo ?? '0'),
    });
  }
  return resultado;
}
