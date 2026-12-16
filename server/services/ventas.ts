import { and, eq, inArray, ne, sql } from 'drizzle-orm';
import type { Db } from '../db/index.ts';
import { bodegas, cobrosVenta, documentosVenta, documentoVentaLineas, emisionesDte, empresas, productos, terceros, usuarios } from '../db/schema.ts';
import { registrarAuditoria } from './auditoria.ts';
import {
  aplicarMovimientos,
  bloquearInventario,
  bodegaPorDefecto,
  pendienteDeDevolver,
  productosConStock,
  validarBodega,
  type ItemMovimiento,
} from './inventario.ts';
import { aMilesimas } from '../../shared/inventario.ts';
import { formatearCantidad, formatearPesos, sumarDias } from '../../shared/formato.ts';
import {
  ACEPTAN_NOTA_CREDITO,
  NOMBRE_DOCUMENTO_VENTA,
  calcularTotales,
  netoDeLinea,
  type CobroVentaNuevo,
  type DocumentoVentaNuevo,
} from '../../shared/ventas.ts';

type Tx = Parameters<Parameters<Db['transaction']>[0]>[0];

import { ErrorNegocio } from './errores.ts';
export { ErrorNegocio };

/** Notas de crédito emitidas sobre un documento de venta (la columna se escribe a mano: ver compras.ts). */
const sumaNotasCreditoVenta = sql<number>`(select coalesce(sum(nc.total), 0) from documentos_venta nc where nc.referencia_id = "documentos_venta"."id" and nc.estado = 'emitido' and nc.tipo = 'nota_credito')`.mapWith(Number);

/** Total cobrado de una factura de venta. */
const sumaCobros = sql<number>`(select coalesce(sum(c.monto), 0) from cobros_venta c where c.documento_id = "documentos_venta"."id")`.mapWith(Number);

/**
 * Saldo por cobrar: en una factura emitida, total menos notas de crédito y cobros. Negativo si
 * el cliente tiene saldo a favor. Las boletas se cobran al emitirse, así que no tienen saldo.
 */
export const saldoVenta = sql<number>`case when ${documentosVenta.tipo} = 'factura' and ${documentosVenta.estado} = 'emitido' then ${documentosVenta.total} - ${sumaNotasCreditoVenta} - ${sumaCobros} else 0 end`.mapWith(Number);

/** Serializa emisiones y cobros de ventas por empresa. */
export async function bloquearVentas(tx: Tx, empresaId: number) {
  await tx.execute(sql`select pg_advisory_xact_lock(3001, ${empresaId})`);
}

/** Días que dura una cotización. */
export const VALIDEZ_COTIZACION_DIAS = 30;

/** Total ya corregido con notas de crédito emitidas sobre un documento. */
export async function totalNotasCredito(tx: Tx | Db, documentoId: number, excluirId?: number): Promise<number> {
  const filtros = [
    eq(documentosVenta.referenciaId, documentoId),
    eq(documentosVenta.tipo, 'nota_credito'),
    eq(documentosVenta.estado, 'emitido'),
  ];
  if (excluirId) filtros.push(ne(documentosVenta.id, excluirId));
  const [fila] = await tx
    .select({ suma: sql<string>`coalesce(sum(${documentosVenta.total}), 0)` })
    .from(documentosVenta)
    .where(and(...filtros));
  return Number(fila?.suma ?? 0);
}

/**
 * Emite un documento de venta dentro de una transacción: valida cliente, productos y
 * referencias, asigna el folio siguiente y guarda las líneas con sus montos calculados.
 */
export async function emitirDocumentoVenta(
  tx: Tx,
  empresaId: number,
  usuarioId: number,
  datos: DocumentoVentaNuevo,
): Promise<number> {
  // Un folio por vez en cada empresa, para que no se repitan ni queden saltos.
  await bloquearVentas(tx, empresaId);

  let terceroId = datos.terceroId ?? null;

  // Referencia: la factura o boleta que corrige una nota de crédito, o la cotización de origen.
  let referencia: typeof documentosVenta.$inferSelect | undefined;
  if (datos.referenciaId) {
    [referencia] = await tx
      .select()
      .from(documentosVenta)
      .where(and(eq(documentosVenta.id, datos.referenciaId), eq(documentosVenta.empresaId, empresaId)));
    if (!referencia) throw new ErrorNegocio('El documento de referencia no existe', 400, 'referenciaId');
    if (referencia.estado !== 'emitido') throw new ErrorNegocio('El documento de referencia está anulado', 409, 'referenciaId');
    if (datos.tipo === 'nota_credito') {
      if (!ACEPTAN_NOTA_CREDITO.includes(referencia.tipo)) {
        throw new ErrorNegocio('Una nota de crédito solo corrige una factura o una boleta', 400, 'referenciaId');
      }
      // La nota de crédito va al mismo cliente del documento que corrige.
      if (referencia.terceroId && terceroId && referencia.terceroId !== terceroId) {
        throw new ErrorNegocio('El cliente debe ser el mismo del documento que corriges', 400, 'terceroId');
      }
      terceroId = referencia.terceroId ?? terceroId;
    } else if (datos.tipo === 'factura' || datos.tipo === 'boleta') {
      if (referencia.tipo !== 'cotizacion') {
        throw new ErrorNegocio('Una factura o boleta solo puede venir de una cotización', 400, 'referenciaId');
      }
      const [convertida] = await tx
        .select({ tipo: documentosVenta.tipo, folio: documentosVenta.folio })
        .from(documentosVenta)
        .where(and(eq(documentosVenta.referenciaId, referencia.id), ne(documentosVenta.tipo, 'nota_credito')))
        .limit(1);
      if (convertida) {
        throw new ErrorNegocio(
          `La cotización ya se convirtió en ${NOMBRE_DOCUMENTO_VENTA[convertida.tipo].toLowerCase()} N° ${convertida.folio}`,
          409,
          'referenciaId',
        );
      }
    } else {
      throw new ErrorNegocio('Una cotización no lleva documento de referencia', 400, 'referenciaId');
    }
  }
  if (datos.tipo === 'nota_credito' && !referencia) {
    throw new ErrorNegocio('Elige el documento que corrige', 400, 'referenciaId');
  }

  // Cliente: se copian sus datos al documento.
  let cliente: typeof terceros.$inferSelect | undefined;
  if (terceroId) {
    [cliente] = await tx
      .select()
      .from(terceros)
      .where(and(eq(terceros.id, terceroId), eq(terceros.empresaId, empresaId)));
    if (!cliente) throw new ErrorNegocio('El cliente no existe', 400, 'terceroId');
    if (datos.tipo !== 'nota_credito') {
      if (!cliente.esCliente) throw new ErrorNegocio(`${cliente.razonSocial} no está marcado como cliente`, 400, 'terceroId');
      if (!cliente.activo) throw new ErrorNegocio(`${cliente.razonSocial} está inactivo`, 400, 'terceroId');
    }
  }

  // Los productos elegidos deben ser de esta empresa.
  const idsProducto = [...new Set(datos.lineas.map((l) => l.productoId).filter((id): id is number => !!id))];
  if (idsProducto.length) {
    const encontrados = await tx
      .select({ id: productos.id })
      .from(productos)
      .where(and(eq(productos.empresaId, empresaId), inArray(productos.id, idsProducto)));
    if (encontrados.length !== idsProducto.length) throw new ErrorNegocio('Uno de los productos no existe', 400, 'lineas');
  }

  const totales = calcularTotales(datos.lineas);

  if (datos.tipo === 'nota_credito' && referencia) {
    const yaCorregido = await totalNotasCredito(tx, referencia.id);
    const disponible = referencia.total - yaCorregido;
    if (totales.total > disponible) {
      throw new ErrorNegocio(
        `La nota de crédito no puede superar ${formatearPesos(disponible)}, lo que queda por corregir del documento`,
        409,
        'lineas',
      );
    }
  }

  // Inventario: las facturas y boletas sacan de bodega los productos que llevan stock, y una
  // nota de crédito los devuelve a la misma bodega si la mercadería vuelve. Las líneas libres
  // (sin producto) y los servicios no mueven stock. Las cotizaciones tampoco.
  const itemsStock: Omit<ItemMovimiento, 'documentoVentaId'>[] = [];
  let bodegaId: number | null = null;
  const vende = datos.tipo === 'factura' || datos.tipo === 'boleta';
  const devuelve = datos.tipo === 'nota_credito' && datos.reingresaStock !== false;
  if (vende || devuelve) {
    const conStock = await productosConStock(tx, empresaId, idsProducto);
    const lineasStock = datos.lineas.filter((l) => l.productoId && conStock.get(l.productoId)?.tipo === 'producto');
    if (vende && lineasStock.length) {
      await bloquearInventario(tx, empresaId);
      bodegaId = datos.bodegaId ? (await validarBodega(tx, empresaId, datos.bodegaId)).id : await bodegaPorDefecto(tx, empresaId);
      for (const l of lineasStock) {
        itemsStock.push({ tipo: 'venta', bodegaId, productoId: l.productoId!, milesimas: -aMilesimas(l.cantidad) });
      }
    }
    if (devuelve && referencia?.bodegaId && lineasStock.length) {
      await bloquearInventario(tx, empresaId);
      bodegaId = referencia.bodegaId;
      const notas = await tx
        .select({ id: documentosVenta.id })
        .from(documentosVenta)
        .where(and(eq(documentosVenta.referenciaId, referencia.id), eq(documentosVenta.tipo, 'nota_credito'), eq(documentosVenta.estado, 'emitido')));
      const pendiente = await pendienteDeDevolver(tx, referencia.id, notas.map((n) => n.id));
      // Se agrupa por producto, por si viene en dos líneas.
      const porProducto = new Map<number, number>();
      for (const l of lineasStock) porProducto.set(l.productoId!, (porProducto.get(l.productoId!) ?? 0) + aMilesimas(l.cantidad));
      for (const [productoId, mil] of porProducto) {
        const p = pendiente.get(productoId);
        // Solo vuelve lo que salió de bodega con el documento original.
        if (!p || p.pendienteMil <= 0) continue;
        if (mil > p.pendienteMil) {
          const producto = conStock.get(productoId)!;
          throw new ErrorNegocio(
            `De ${producto.codigo} quedan ${formatearCantidad(p.pendienteMil / 1000)} por devolver. Corrige la cantidad o desmarca la devolución a bodega.`,
            409,
            'lineas',
          );
        }
        const costoTotal = mil === p.pendienteMil ? p.pendienteCosto : Math.round((p.pendienteCosto * mil) / p.pendienteMil);
        itemsStock.push({ tipo: 'devolucion_venta', bodegaId, productoId, milesimas: mil, costoTotal });
      }
    }
  }

  const [ultimo] = await tx
    .select({ folio: sql<number>`coalesce(max(${documentosVenta.folio}), 0)` })
    .from(documentosVenta)
    .where(and(eq(documentosVenta.empresaId, empresaId), eq(documentosVenta.tipo, datos.tipo)));
  const folio = Number(ultimo?.folio ?? 0) + 1;

  const fechaVencimiento =
    datos.tipo === 'cotizacion'
      ? sumarDias(datos.fecha, VALIDEZ_COTIZACION_DIAS)
      : datos.tipo === 'factura'
        ? sumarDias(datos.fecha, cliente?.plazoPagoDias ?? 0)
        : null;

  const [doc] = await tx
    .insert(documentosVenta)
    .values({
      empresaId,
      tipo: datos.tipo,
      folio,
      fecha: datos.fecha,
      fechaVencimiento,
      terceroId,
      clienteRut: cliente?.rut ?? null,
      clienteRazonSocial: cliente?.razonSocial ?? null,
      clienteGiro: cliente?.giro ?? null,
      clienteDireccion: cliente?.direccion ?? null,
      clienteComuna: cliente?.comuna ?? null,
      clienteCiudad: cliente?.ciudad ?? null,
      ...totales,
      referenciaId: referencia?.id ?? null,
      bodegaId,
      motivo: datos.motivo,
      observaciones: datos.observaciones,
      creadoPor: usuarioId,
    })
    .returning({ id: documentosVenta.id });
  if (!doc) throw new Error('No se pudo guardar el documento');

  await tx.insert(documentoVentaLineas).values(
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
    await aplicarMovimientos(
      tx,
      empresaId,
      usuarioId,
      datos.fecha,
      itemsStock.map((i) => ({ ...i, documentoVentaId: doc.id, nota: `${NOMBRE_DOCUMENTO_VENTA[datos.tipo]} N° ${folio}` })),
    );
  }

  await registrarAuditoria(
    {
      empresaId,
      usuarioId,
      accion: 'emitir',
      entidad: 'documento_venta',
      entidadId: doc.id,
      detalle: { tipo: datos.tipo, folio, total: totales.total, referenciaId: referencia?.id ?? null },
    },
    tx,
  );
  return doc.id;
}

/** Documento completo con sus líneas y los datos de la empresa emisora, para mostrar o imprimir. */
export async function obtenerDocumentoVenta(db: Db, empresaId: number, id: number) {
  const [doc] = await db
    .select()
    .from(documentosVenta)
    .where(and(eq(documentosVenta.id, id), eq(documentosVenta.empresaId, empresaId)));
  if (!doc) return null;
  const lineas = await db
    .select()
    .from(documentoVentaLineas)
    .where(eq(documentoVentaLineas.documentoId, id))
    .orderBy(documentoVentaLineas.orden);
  const [empresa] = await db.select().from(empresas).where(eq(empresas.id, empresaId));
  const bodega = doc.bodegaId
    ? ((await db.select({ id: bodegas.id, codigo: bodegas.codigo, nombre: bodegas.nombre }).from(bodegas).where(eq(bodegas.id, doc.bodegaId)))[0] ?? null)
    : null;
  const referencia = doc.referenciaId
    ? (
        await db
          .select({ id: documentosVenta.id, tipo: documentosVenta.tipo, folio: documentosVenta.folio, fecha: documentosVenta.fecha, total: documentosVenta.total })
          .from(documentosVenta)
          .where(eq(documentosVenta.id, doc.referenciaId))
      )[0]
    : null;
  // Documentos que nacen de este: notas de crédito, o la factura de una cotización.
  const derivados = await db
    .select({ id: documentosVenta.id, tipo: documentosVenta.tipo, folio: documentosVenta.folio, fecha: documentosVenta.fecha, total: documentosVenta.total, estado: documentosVenta.estado })
    .from(documentosVenta)
    .where(eq(documentosVenta.referenciaId, id))
    .orderBy(documentosVenta.id);
  const corregido = derivados.filter((d) => d.tipo === 'nota_credito' && d.estado === 'emitido').reduce((s, d) => s + d.total, 0);
  const cobros = await db
    .select({
      id: cobrosVenta.id,
      fecha: cobrosVenta.fecha,
      monto: cobrosVenta.monto,
      medio: cobrosVenta.medio,
      referencia: cobrosVenta.referencia,
      nota: cobrosVenta.nota,
      registradoPor: usuarios.nombre,
    })
    .from(cobrosVenta)
    .leftJoin(usuarios, eq(usuarios.id, cobrosVenta.creadoPor))
    .where(eq(cobrosVenta.documentoId, id))
    .orderBy(cobrosVenta.fecha, cobrosVenta.id);
  const totalCobrado = cobros.reduce((s, c) => s + c.monto, 0);
  const [dte] = await db
    .select({
      proveedor: emisionesDte.proveedor,
      ambiente: emisionesDte.ambiente,
      tipoDte: emisionesDte.tipoDte,
      folioDte: emisionesDte.folioDte,
      estado: emisionesDte.estado,
      trackId: emisionesDte.trackId,
      mensaje: emisionesDte.mensaje,
      tieneXml: sql<boolean>`${emisionesDte.xmlDocumentoId} is not null`,
      tienePdf: sql<boolean>`${emisionesDte.pdfDocumentoId} is not null`,
      actualizadoEn: emisionesDte.actualizadoEn,
    })
    .from(emisionesDte)
    .where(eq(emisionesDte.documentoVentaId, id));
  const cobrable = doc.tipo === 'factura' && doc.estado === 'emitido';
  return {
    ...doc,
    nombreTipo: NOMBRE_DOCUMENTO_VENTA[doc.tipo],
    lineas,
    empresa: empresa!,
    bodega,
    referencia: referencia ?? null,
    derivados,
    /** Total menos las notas de crédito emitidas. */
    saldo: doc.total - corregido,
    cobros,
    totalCobrado,
    /** Lo que falta cobrar de una factura; cero en los demás documentos. */
    porCobrar: cobrable ? doc.total - corregido - totalCobrado : 0,
    /** Emisión electrónica ante el SII (o simulación), si se hizo. */
    dte: dte ?? null,
  };
}
export type DocumentoVentaCompleto = NonNullable<Awaited<ReturnType<typeof obtenerDocumentoVenta>>>;

/** Saldo por cobrar de una factura, leído dentro de la transacción. */
async function saldoDe(tx: Tx, id: number): Promise<number> {
  const [fila] = await tx.select({ saldo: saldoVenta }).from(documentosVenta).where(eq(documentosVenta.id, id));
  return fila?.saldo ?? 0;
}

/** Registra un cobro a una factura de venta, sin pasar de su saldo. */
export async function registrarCobroVenta(tx: Tx, empresaId: number, usuarioId: number, documentoId: number, datos: CobroVentaNuevo) {
  await bloquearVentas(tx, empresaId);
  const [doc] = await tx
    .select()
    .from(documentosVenta)
    .where(and(eq(documentosVenta.id, documentoId), eq(documentosVenta.empresaId, empresaId)));
  if (!doc) throw new ErrorNegocio('Documento no encontrado', 404);
  if (doc.tipo === 'boleta') throw new ErrorNegocio('Las boletas se consideran cobradas al emitirse', 400);
  if (doc.tipo !== 'factura') throw new ErrorNegocio('Los cobros se registran en la factura', 400);
  if (doc.estado !== 'emitido') throw new ErrorNegocio('La factura está anulada', 409);
  const saldo = await saldoDe(tx, documentoId);
  if (saldo <= 0) throw new ErrorNegocio('La factura ya no tiene saldo por cobrar', 409, 'monto');
  if (datos.monto > saldo) throw new ErrorNegocio(`El cobro no puede superar el saldo de ${formatearPesos(saldo)}`, 409, 'monto');
  const [cobro] = await tx
    .insert(cobrosVenta)
    .values({ empresaId, documentoId, ...datos, creadoPor: usuarioId })
    .returning({ id: cobrosVenta.id });
  await registrarAuditoria(
    {
      empresaId,
      usuarioId,
      accion: 'cobrar',
      entidad: 'documento_venta',
      entidadId: documentoId,
      detalle: { cobroId: cobro!.id, monto: datos.monto, medio: datos.medio, fecha: datos.fecha },
    },
    tx,
  );
}

/** Elimina un cobro registrado por error. Queda en la auditoría con sus datos. */
export async function eliminarCobroVenta(tx: Tx, empresaId: number, usuarioId: number, documentoId: number, cobroId: number) {
  await bloquearVentas(tx, empresaId);
  const [cobro] = await tx
    .select()
    .from(cobrosVenta)
    .where(and(eq(cobrosVenta.id, cobroId), eq(cobrosVenta.documentoId, documentoId), eq(cobrosVenta.empresaId, empresaId)));
  if (!cobro) throw new ErrorNegocio('Cobro no encontrado', 404);
  await tx.delete(cobrosVenta).where(eq(cobrosVenta.id, cobroId));
  await registrarAuditoria(
    {
      empresaId,
      usuarioId,
      accion: 'eliminar_cobro',
      entidad: 'documento_venta',
      entidadId: documentoId,
      detalle: { cobroId, monto: cobro.monto, medio: cobro.medio, fecha: cobro.fecha, referencia: cobro.referencia },
    },
    tx,
  );
}
