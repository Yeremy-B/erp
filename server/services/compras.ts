import { and, eq, inArray, sql } from 'drizzle-orm';
import type { Db } from '../db/index.ts';
import {
  bodegas,
  documentoCompraLineas,
  documentosCompra,
  movimientosInventario,
  pagosCompra,
  terceros,
  usuarios,
} from '../db/schema.ts';
import { esDuplicado } from '../db/errores.ts';
import { registrarAuditoria } from './auditoria.ts';
import { ErrorNegocio } from './errores.ts';
import {
  aplicarMovimientos,
  bloquearInventario,
  bodegaPorDefecto,
  productosConStock,
  validarBodega,
  type ItemMovimiento,
} from './inventario.ts';
import { aMilesimas } from '../../shared/inventario.ts';
import { formatearCantidad, formatearPesos, sumarDias } from '../../shared/formato.ts';
import { netoDeLinea } from '../../shared/ventas.ts';
import {
  NOMBRE_DOCUMENTO_COMPRA,
  totalesDeCompra,
  type DocumentoCompraNuevo,
  type PagoCompraNuevo,
} from '../../shared/compras.ts';

type Tx = Parameters<Parameters<Db['transaction']>[0]>[0];

/**
 * Un cambio de compras a la vez por empresa: así dos personas no pagan la misma factura
 * por encima de su saldo, ni registran dos notas de crédito que juntas la superen.
 */
async function bloquearCompras(tx: Tx, empresaId: number): Promise<void> {
  await tx.execute(sql`select pg_advisory_xact_lock(3003, ${empresaId})`);
}

/*
 * En las subconsultas la factura se nombra "documentos_compra"."id", con la tabla escrita:
 * drizzle a veces escribe las columnas sin tabla, y dentro de la subconsulta un "id" suelto
 * sería el de la nota o el del pago.
 */

/** Total de notas de crédito registradas sobre una factura de compra. */
const sumaNotasCredito = sql<number>`(select coalesce(sum(nc.total), 0) from documentos_compra nc where nc.referencia_id = "documentos_compra"."id" and nc.estado = 'registrado' and nc.tipo = 'nota_credito')`.mapWith(Number);

/** Total pagado de una factura de compra. */
const sumaPagos = sql<number>`(select coalesce(sum(p.monto), 0) from pagos_compra p where p.documento_id = "documentos_compra"."id")`.mapWith(Number);

/**
 * Saldo por pagar: en una factura registrada, total menos notas de crédito y pagos.
 * Negativo si hay saldo a favor. Las notas de crédito y los anulados no tienen saldo propio.
 */
export const saldoCompra = sql<number>`case when ${documentosCompra.tipo} = 'factura' and ${documentosCompra.estado} = 'registrado' then ${documentosCompra.total} - ${sumaNotasCredito} - ${sumaPagos} else 0 end`.mapWith(Number);

/** Mercadería que entró con una factura y sigue sin devolverse al proveedor, por producto y bodega. */
async function pendienteDeDevolver(tx: Tx, facturaId: number) {
  const notas = await tx
    .select({ id: documentosCompra.id })
    .from(documentosCompra)
    .where(eq(documentosCompra.referenciaId, facturaId));
  const filas = await tx
    .select({
      productoId: movimientosInventario.productoId,
      cantidad: sql<string>`sum(${movimientosInventario.cantidad})`,
      costo: sql<string>`sum(${movimientosInventario.costo})`,
    })
    .from(movimientosInventario)
    .where(inArray(movimientosInventario.documentoCompraId, [facturaId, ...notas.map((n) => n.id)]))
    .groupBy(movimientosInventario.productoId);
  return new Map(
    filas.map((f) => [f.productoId, { pendienteMil: Math.round(Number(f.cantidad) * 1000), pendienteCosto: Number(f.costo) }]),
  );
}

function notaMovimiento(tipo: keyof typeof NOMBRE_DOCUMENTO_COMPRA, folio: number, proveedor: string): string {
  return `${NOMBRE_DOCUMENTO_COMPRA[tipo]} N° ${folio}, ${proveedor}`.slice(0, 200);
}

/**
 * Registra una factura o nota de crédito de un proveedor. Una factura hace entrar a bodega los
 * productos que llevan stock, al costo neto de cada línea; una nota de crédito con devolución
 * los saca de la bodega a la que entraron, al costo con que entraron.
 */
export async function registrarDocumentoCompra(
  tx: Tx,
  empresaId: number,
  usuarioId: number,
  datos: DocumentoCompraNuevo,
): Promise<number> {
  await bloquearCompras(tx, empresaId);

  const [proveedor] = await tx
    .select()
    .from(terceros)
    .where(and(eq(terceros.id, datos.terceroId), eq(terceros.empresaId, empresaId)));
  if (!proveedor) throw new ErrorNegocio('El proveedor no existe', 400, 'terceroId');
  if (datos.tipo === 'factura') {
    if (!proveedor.esProveedor) throw new ErrorNegocio(`${proveedor.razonSocial} no está marcado como proveedor`, 400, 'terceroId');
    if (!proveedor.activo) throw new ErrorNegocio(`${proveedor.razonSocial} está inactivo`, 400, 'terceroId');
  }

  let referencia: typeof documentosCompra.$inferSelect | undefined;
  if (datos.tipo === 'nota_credito') {
    if (!datos.referenciaId) throw new ErrorNegocio('Elige la factura que corrige', 400, 'referenciaId');
    [referencia] = await tx
      .select()
      .from(documentosCompra)
      .where(and(eq(documentosCompra.id, datos.referenciaId), eq(documentosCompra.empresaId, empresaId)));
    if (!referencia) throw new ErrorNegocio('La factura de referencia no existe', 400, 'referenciaId');
    if (referencia.tipo !== 'factura') throw new ErrorNegocio('Una nota de crédito solo corrige una factura', 400, 'referenciaId');
    if (referencia.estado !== 'registrado') throw new ErrorNegocio('La factura de referencia está anulada', 409, 'referenciaId');
    if (referencia.terceroId !== proveedor.id) {
      throw new ErrorNegocio('La nota de crédito debe ser del mismo proveedor de la factura', 400, 'terceroId');
    }
  } else if (datos.referenciaId) {
    throw new ErrorNegocio('Una factura de compra no lleva documento de referencia', 400, 'referenciaId');
  }

  const [repetido] = await tx
    .select({ id: documentosCompra.id })
    .from(documentosCompra)
    .where(
      and(
        eq(documentosCompra.empresaId, empresaId),
        eq(documentosCompra.terceroId, proveedor.id),
        eq(documentosCompra.tipo, datos.tipo),
        eq(documentosCompra.folio, datos.folio),
        eq(documentosCompra.estado, 'registrado'),
      ),
    );
  if (repetido) {
    throw new ErrorNegocio(
      `Ya registraste la ${NOMBRE_DOCUMENTO_COMPRA[datos.tipo].toLowerCase()} N° ${datos.folio} de ${proveedor.razonSocial}`,
      409,
      'folio',
    );
  }

  const idsProducto = [...new Set(datos.lineas.map((l) => l.productoId).filter((id): id is number => !!id))];
  const conStock = await productosConStock(tx, empresaId, idsProducto);
  if (conStock.size !== idsProducto.length) throw new ErrorNegocio('Uno de los productos no existe', 400, 'lineas');

  const totales = totalesDeCompra(datos);

  if (referencia) {
    const [fila] = await tx
      .select({ suma: sql<string>`coalesce(sum(${documentosCompra.total}), 0)` })
      .from(documentosCompra)
      .where(and(eq(documentosCompra.referenciaId, referencia.id), eq(documentosCompra.estado, 'registrado')));
    const disponible = referencia.total - Number(fila?.suma ?? 0);
    if (totales.total > disponible) {
      throw new ErrorNegocio(
        `La nota de crédito no puede superar ${formatearPesos(disponible)}, lo que queda por corregir de la factura`,
        409,
        'lineas',
      );
    }
  }

  // Inventario. Las líneas libres y los servicios no mueven stock.
  const lineasStock = datos.lineas.filter((l) => l.productoId && conStock.get(l.productoId)?.tipo === 'producto');
  const itemsStock: Omit<ItemMovimiento, 'documentoCompraId'>[] = [];
  let bodegaId: number | null = null;
  if (datos.tipo === 'factura' && lineasStock.length) {
    await bloquearInventario(tx, empresaId);
    bodegaId = datos.bodegaId ? (await validarBodega(tx, empresaId, datos.bodegaId)).id : await bodegaPorDefecto(tx, empresaId);
    for (const l of lineasStock) {
      // El costo es el neto de la línea, con su descuento. El IVA de compras es crédito fiscal, no costo.
      itemsStock.push({ tipo: 'compra', bodegaId, productoId: l.productoId!, milesimas: aMilesimas(l.cantidad), costoTotal: netoDeLinea(l) });
    }
  }
  if (datos.tipo === 'nota_credito' && datos.devuelveStock && referencia?.bodegaId && lineasStock.length) {
    await bloquearInventario(tx, empresaId);
    bodegaId = referencia.bodegaId;
    const pendiente = await pendienteDeDevolver(tx, referencia.id);
    const porProducto = new Map<number, number>();
    for (const l of lineasStock) porProducto.set(l.productoId!, (porProducto.get(l.productoId!) ?? 0) + aMilesimas(l.cantidad));
    for (const [productoId, mil] of porProducto) {
      const p = pendiente.get(productoId);
      // Solo se devuelve lo que entró con esta factura.
      if (!p || p.pendienteMil <= 0) continue;
      if (mil > p.pendienteMil) {
        throw new ErrorNegocio(
          `De ${conStock.get(productoId)!.codigo} quedan ${formatearCantidad(p.pendienteMil / 1000)} por devolver de esta factura. Corrige la cantidad o desmarca la devolución.`,
          409,
          'lineas',
        );
      }
      const costoTotal = mil === p.pendienteMil ? p.pendienteCosto : Math.round((p.pendienteCosto * mil) / p.pendienteMil);
      itemsStock.push({ tipo: 'devolucion_compra', bodegaId, productoId, milesimas: -mil, costoTotal });
    }
  }

  const fechaVencimiento =
    datos.fechaVencimiento ?? (datos.tipo === 'factura' ? sumarDias(datos.fecha, proveedor.plazoPagoDias) : null);

  let doc: { id: number } | undefined;
  try {
    [doc] = await tx
      .insert(documentosCompra)
      .values({
        empresaId,
        tipo: datos.tipo,
        folio: datos.folio,
        fecha: datos.fecha,
        fechaVencimiento,
        terceroId: proveedor.id,
        proveedorRut: proveedor.rut,
        proveedorRazonSocial: proveedor.razonSocial,
        ...totales,
        referenciaId: referencia?.id ?? null,
        bodegaId,
        motivo: datos.motivo,
        observaciones: datos.observaciones,
        creadoPor: usuarioId,
      })
      .returning({ id: documentosCompra.id });
  } catch (e) {
    if (esDuplicado(e)) throw new ErrorNegocio(`Ese documento de ${proveedor.razonSocial} ya está registrado`, 409, 'folio');
    throw e;
  }
  if (!doc) throw new Error('No se pudo guardar el documento');

  await tx.insert(documentoCompraLineas).values(
    datos.lineas.map((l, i) => ({
      documentoId: doc.id,
      orden: i + 1,
      productoId: l.productoId ?? null,
      codigo: l.codigo,
      descripcion: l.descripcion,
      cantidad: l.cantidad,
      unidad: l.unidad,
      precioUnitario: l.precioUnitario,
      descuento: l.descuento,
      exento: l.exento,
      monto: netoDeLinea(l),
    })),
  );

  if (itemsStock.length) {
    const nota = notaMovimiento(datos.tipo, datos.folio, proveedor.razonSocial);
    await aplicarMovimientos(
      tx,
      empresaId,
      usuarioId,
      datos.fecha,
      itemsStock.map((i) => ({ ...i, documentoCompraId: doc.id, nota })),
    );
  }

  await registrarAuditoria(
    {
      empresaId,
      usuarioId,
      accion: 'registrar',
      entidad: 'documento_compra',
      entidadId: doc.id,
      detalle: { tipo: datos.tipo, folio: datos.folio, proveedor: proveedor.rut, total: totales.total, referenciaId: referencia?.id ?? null },
    },
    tx,
  );
  return doc.id;
}

/**
 * Anula un documento de compra registrado por error. Una factura no se anula si tiene pagos
 * o notas de crédito vigentes. La mercadería que movió vuelve atrás al mismo costo.
 */
export async function anularDocumentoCompra(tx: Tx, empresaId: number, usuarioId: number, id: number, motivo: string) {
  await bloquearCompras(tx, empresaId);
  const [doc] = await tx
    .select()
    .from(documentosCompra)
    .where(and(eq(documentosCompra.id, id), eq(documentosCompra.empresaId, empresaId)));
  if (!doc) throw new ErrorNegocio('Documento no encontrado', 404);
  if (doc.estado !== 'registrado') throw new ErrorNegocio('El documento ya estaba anulado', 409);

  if (doc.tipo === 'factura') {
    const [nota] = await tx
      .select({ folio: documentosCompra.folio })
      .from(documentosCompra)
      .where(and(eq(documentosCompra.referenciaId, id), eq(documentosCompra.estado, 'registrado')))
      .limit(1);
    if (nota) throw new ErrorNegocio(`Primero anula la nota de crédito N° ${nota.folio}, que corrige esta factura`, 409);
    const [pago] = await tx.select({ id: pagosCompra.id }).from(pagosCompra).where(eq(pagosCompra.documentoId, id)).limit(1);
    if (pago) throw new ErrorNegocio('La factura tiene pagos registrados. Elimina los pagos antes de anularla.', 409);
  }

  // Lo que el documento movió, neto por bodega y producto, vuelve atrás al mismo costo.
  const movido = await tx
    .select({
      bodegaId: movimientosInventario.bodegaId,
      productoId: movimientosInventario.productoId,
      cantidad: sql<string>`sum(${movimientosInventario.cantidad})`,
      costo: sql<string>`sum(${movimientosInventario.costo})`,
    })
    .from(movimientosInventario)
    .where(eq(movimientosInventario.documentoCompraId, id))
    .groupBy(movimientosInventario.bodegaId, movimientosInventario.productoId);
  const items: ItemMovimiento[] = movido
    .map((m) => ({ ...m, mil: Math.round(Number(m.cantidad) * 1000), valor: Number(m.costo) }))
    .filter((m) => m.mil !== 0)
    .map((m) => ({
      tipo: 'anulacion_compra' as const,
      bodegaId: m.bodegaId,
      productoId: m.productoId,
      milesimas: -m.mil,
      costoTotal: Math.abs(m.valor),
      documentoCompraId: id,
      nota: `Anula ${notaMovimiento(doc.tipo, doc.folio, doc.proveedorRazonSocial)}`.slice(0, 200),
    }));
  if (items.length) {
    await bloquearInventario(tx, empresaId);
    try {
      await aplicarMovimientos(tx, empresaId, usuarioId, doc.fecha, items);
    } catch (e) {
      if (e instanceof ErrorNegocio) {
        throw new ErrorNegocio(`No se puede anular porque parte de la mercadería ya salió. ${e.message}`, 409);
      }
      throw e;
    }
  }

  await tx
    .update(documentosCompra)
    .set({ estado: 'anulado', anuladoPor: usuarioId, anuladoEn: new Date(), motivoAnulacion: motivo })
    .where(eq(documentosCompra.id, id));
  await registrarAuditoria(
    {
      empresaId,
      usuarioId,
      accion: 'anular',
      entidad: 'documento_compra',
      entidadId: id,
      detalle: { tipo: doc.tipo, folio: doc.folio, proveedor: doc.proveedorRut, motivo },
    },
    tx,
  );
}

/** Saldo por pagar de una factura, leído dentro de la transacción. */
async function saldoDe(tx: Tx, id: number): Promise<number> {
  const [fila] = await tx.select({ saldo: saldoCompra }).from(documentosCompra).where(eq(documentosCompra.id, id));
  return fila?.saldo ?? 0;
}

/** Registra un pago a una factura de compra, sin pasar de su saldo. */
export async function registrarPagoCompra(tx: Tx, empresaId: number, usuarioId: number, documentoId: number, datos: PagoCompraNuevo) {
  await bloquearCompras(tx, empresaId);
  const [doc] = await tx
    .select()
    .from(documentosCompra)
    .where(and(eq(documentosCompra.id, documentoId), eq(documentosCompra.empresaId, empresaId)));
  if (!doc) throw new ErrorNegocio('Documento no encontrado', 404);
  if (doc.tipo !== 'factura') throw new ErrorNegocio('Los pagos se registran en la factura, no en la nota de crédito', 400);
  if (doc.estado !== 'registrado') throw new ErrorNegocio('La factura está anulada', 409);
  const saldo = await saldoDe(tx, documentoId);
  if (saldo <= 0) throw new ErrorNegocio('La factura ya no tiene saldo por pagar', 409, 'monto');
  if (datos.monto > saldo) throw new ErrorNegocio(`El pago no puede superar el saldo de ${formatearPesos(saldo)}`, 409, 'monto');
  const [pago] = await tx
    .insert(pagosCompra)
    .values({ empresaId, documentoId, ...datos, creadoPor: usuarioId })
    .returning({ id: pagosCompra.id });
  await registrarAuditoria(
    {
      empresaId,
      usuarioId,
      accion: 'pagar',
      entidad: 'documento_compra',
      entidadId: documentoId,
      detalle: { pagoId: pago!.id, monto: datos.monto, medio: datos.medio, fecha: datos.fecha },
    },
    tx,
  );
}

/** Elimina un pago registrado por error. Queda en la auditoría con sus datos. */
export async function eliminarPagoCompra(tx: Tx, empresaId: number, usuarioId: number, documentoId: number, pagoId: number) {
  await bloquearCompras(tx, empresaId);
  const [pago] = await tx
    .select()
    .from(pagosCompra)
    .where(and(eq(pagosCompra.id, pagoId), eq(pagosCompra.documentoId, documentoId), eq(pagosCompra.empresaId, empresaId)));
  if (!pago) throw new ErrorNegocio('Pago no encontrado', 404);
  await tx.delete(pagosCompra).where(eq(pagosCompra.id, pagoId));
  await registrarAuditoria(
    {
      empresaId,
      usuarioId,
      accion: 'eliminar_pago',
      entidad: 'documento_compra',
      entidadId: documentoId,
      detalle: { pagoId, monto: pago.monto, medio: pago.medio, fecha: pago.fecha, referencia: pago.referencia },
    },
    tx,
  );
}

/** Documento completo: líneas, bodega, factura de origen, notas de crédito, pagos y saldo. */
export async function obtenerDocumentoCompra(db: Db, empresaId: number, id: number) {
  const [doc] = await db
    .select()
    .from(documentosCompra)
    .where(and(eq(documentosCompra.id, id), eq(documentosCompra.empresaId, empresaId)));
  if (!doc) return null;
  const lineas = await db
    .select()
    .from(documentoCompraLineas)
    .where(eq(documentoCompraLineas.documentoId, id))
    .orderBy(documentoCompraLineas.orden);
  const bodega = doc.bodegaId
    ? ((await db.select({ id: bodegas.id, codigo: bodegas.codigo, nombre: bodegas.nombre }).from(bodegas).where(eq(bodegas.id, doc.bodegaId)))[0] ?? null)
    : null;
  const columnasVinculado = {
    id: documentosCompra.id,
    tipo: documentosCompra.tipo,
    folio: documentosCompra.folio,
    fecha: documentosCompra.fecha,
    total: documentosCompra.total,
    estado: documentosCompra.estado,
  };
  const referencia = doc.referenciaId
    ? ((await db.select(columnasVinculado).from(documentosCompra).where(eq(documentosCompra.id, doc.referenciaId)))[0] ?? null)
    : null;
  const notasCredito = await db
    .select(columnasVinculado)
    .from(documentosCompra)
    .where(eq(documentosCompra.referenciaId, id))
    .orderBy(documentosCompra.id);
  const pagos = await db
    .select({
      id: pagosCompra.id,
      fecha: pagosCompra.fecha,
      monto: pagosCompra.monto,
      medio: pagosCompra.medio,
      referencia: pagosCompra.referencia,
      nota: pagosCompra.nota,
      registradoPor: usuarios.nombre,
    })
    .from(pagosCompra)
    .leftJoin(usuarios, eq(usuarios.id, pagosCompra.creadoPor))
    .where(eq(pagosCompra.documentoId, id))
    .orderBy(pagosCompra.fecha, pagosCompra.id);
  const totalNotasCredito = notasCredito.filter((n) => n.estado === 'registrado').reduce((s, n) => s + n.total, 0);
  const totalPagado = pagos.reduce((s, p) => s + p.monto, 0);
  const vigente = doc.tipo === 'factura' && doc.estado === 'registrado';
  return {
    ...doc,
    nombreTipo: NOMBRE_DOCUMENTO_COMPRA[doc.tipo],
    lineas,
    bodega,
    referencia,
    notasCredito,
    pagos,
    totalNotasCredito,
    totalPagado,
    /** Por pagar. Negativo si hay saldo a favor. Cero en notas de crédito y anulados. */
    saldo: vigente ? doc.total - totalNotasCredito - totalPagado : 0,
  };
}
export type DocumentoCompraCompleto = NonNullable<Awaited<ReturnType<typeof obtenerDocumentoCompra>>>;

