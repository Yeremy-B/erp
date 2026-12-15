import { and, eq, inArray, ne, sql } from 'drizzle-orm';
import type { Db } from '../db/index.ts';
import { documentosVenta, documentoVentaLineas, empresas, productos, terceros } from '../db/schema.ts';
import { registrarAuditoria } from './auditoria.ts';
import { formatearPesos, sumarDias } from '../../shared/formato.ts';
import {
  ACEPTAN_NOTA_CREDITO,
  NOMBRE_DOCUMENTO_VENTA,
  calcularTotales,
  netoDeLinea,
  type DocumentoVentaNuevo,
} from '../../shared/ventas.ts';

type Tx = Parameters<Parameters<Db['transaction']>[0]>[0];

/** Error de una regla del negocio, con el código HTTP y el campo al que se refiere. */
export class ErrorNegocio extends Error {
  constructor(
    message: string,
    public estado = 400,
    public campo?: string,
  ) {
    super(message);
  }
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
  await tx.execute(sql`select pg_advisory_xact_lock(3001, ${empresaId})`);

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
  return {
    ...doc,
    nombreTipo: NOMBRE_DOCUMENTO_VENTA[doc.tipo],
    lineas,
    empresa: empresa!,
    referencia: referencia ?? null,
    derivados,
    /** Total menos las notas de crédito emitidas. */
    saldo: doc.total - corregido,
  };
}
export type DocumentoVentaCompleto = NonNullable<Awaited<ReturnType<typeof obtenerDocumentoVenta>>>;
