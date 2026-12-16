import { and, eq, sql } from 'drizzle-orm';
import type { Db } from '../db/index.ts';
import { configuracionDte, documentosVenta, emisionesDte } from '../db/schema.ts';
import { registrarAuditoria } from './auditoria.ts';
import { guardarDocumento } from './documentos.ts';
import { ErrorNegocio } from './errores.ts';
import { esEmpresaPractica } from './practica.ts';
import { obtenerDocumentoVenta, totalNotasCredito } from './ventas.ts';
import {
  ErrorProveedorDte,
  armarDte,
  clienteLibreDte,
  clienteSimulado,
  nombreArchivoDte,
  requisitosDte,
  type ClienteDte,
  type ReferenciaDte,
} from './dte.ts';
import {
  AMBIENTE_DE_PROVEEDOR,
  ESTADOS_REINTENTABLES,
  ESTADOS_VIGENTES,
  NOMBRE_TIPO_DTE,
  codigoReferenciaNotaCredito,
  tipoDteDe,
  type ConfiguracionDte,
  type ProveedorDte,
  type TipoDte,
} from '../../shared/dte.ts';

type Tx = Parameters<Parameters<Db['transaction']>[0]>[0];

/** Una emisión que lleva más que esto en "enviando" se da por cortada y se puede reintentar. */
const MINUTOS_PENDIENTE = 5;

/** Serializa las emisiones electrónicas por empresa. */
async function bloquearDte(tx: Tx, empresaId: number) {
  await tx.execute(sql`select pg_advisory_xact_lock(3007, ${empresaId})`);
}

export async function obtenerConfiguracionDte(db: Db | Tx, empresaId: number): Promise<ConfiguracionDte | null> {
  const [fila] = await db.select().from(configuracionDte).where(eq(configuracionDte.empresaId, empresaId));
  if (!fila) return null;
  return {
    proveedor: fila.proveedor,
    giro: fila.giro,
    actecos: fila.actecos,
    codigoSucursal: fila.codigoSucursal,
    resolucionNumero: fila.resolucionNumero,
    resolucionFecha: fila.resolucionFecha,
  };
}

/** True si el servidor tiene lo necesario para hablar con el proveedor. */
export function proveedorDisponible(proveedor: ProveedorDte): boolean {
  if (proveedor === 'libredte') return !!process.env.LIBREDTE_HASH?.trim();
  return true;
}

/** Cliente del proveedor externo. La simulación se arma aparte porque su folio se reserva antes. */
let fabricaLibreDte: () => ClienteDte = () =>
  clienteLibreDte({ url: process.env.LIBREDTE_URL?.trim() || 'https://libredte.cl', hash: process.env.LIBREDTE_HASH!.trim() });

/** Solo para las pruebas: reemplaza la conexión a LibreDTE. */
export function usarClienteLibreDte(fabrica: () => ClienteDte) {
  fabricaLibreDte = fabrica;
}

/**
 * Emite ante el SII (o en la simulación) un documento de venta ya registrado. La emisión se
 * marca como "enviando" antes de llamar al proveedor, para que dos personas no la manden a la vez,
 * y se completa con el folio, el estado y los archivos que devuelve.
 */
export async function emitirDte(db: Db, empresaId: number, usuarioId: number, documentoId: number) {
  const doc = await obtenerDocumentoVenta(db, empresaId, documentoId);
  if (!doc) throw new ErrorNegocio('Documento no encontrado', 404);
  const tipo = tipoDteDe(doc.tipo, doc.neto, doc.exento);
  if (!tipo) throw new ErrorNegocio('Las cotizaciones no se emiten ante el SII', 400);
  if (doc.estado !== 'emitido') throw new ErrorNegocio('El documento está anulado', 409);
  const config = await obtenerConfiguracionDte(db, empresaId);
  if (!config) throw new ErrorNegocio('Primero completa la configuración de facturación electrónica', 409);
  if (config.proveedor !== 'simulado' && (await esEmpresaPractica(db, empresaId))) {
    throw new ErrorNegocio('En una empresa de práctica la facturación electrónica es solo simulada', 409);
  }
  if (!proveedorDisponible(config.proveedor)) {
    throw new ErrorNegocio('El servidor no tiene las credenciales del proveedor. Pide que agreguen LIBREDTE_HASH al archivo .env.', 409);
  }
  const ambiente = AMBIENTE_DE_PROVEEDOR[config.proveedor];
  const faltas = requisitosDte(doc, tipo, config);
  if (faltas.length) throw new ErrorNegocio(`Antes de emitir: ${faltas.join('; ')}`, 409);

  // Una nota de crédito electrónica referencia al DTE del documento que corrige.
  let referencia: ReferenciaDte | null = null;
  if (doc.tipo === 'nota_credito' && doc.referencia) {
    const [ref] = await db.select().from(emisionesDte).where(eq(emisionesDte.documentoVentaId, doc.referencia.id));
    if (!ref || !ref.folioDte || !ESTADOS_VIGENTES.includes(ref.estado)) {
      throw new ErrorNegocio('Primero emite electrónicamente el documento que corrige esta nota de crédito', 409);
    }
    if (ref.ambiente !== ambiente) {
      throw new ErrorNegocio('El documento que corrige se emitió en otro ambiente. Emite la nota de crédito con el mismo proveedor.', 409);
    }
    const yaCorregido = await totalNotasCredito(db, doc.referencia.id, doc.id);
    referencia = {
      tipoDte: ref.tipoDte as TipoDte,
      folioDte: ref.folioDte,
      fecha: doc.referencia.fecha,
      codigo: codigoReferenciaNotaCredito(doc.total, doc.referencia.total, yaCorregido),
      razon: doc.motivo ?? '',
    };
  }

  // Paso 1: se reserva la emisión (y en la simulación, el folio).
  const reserva = await db.transaction(async (tx) => {
    await bloquearDte(tx, empresaId);
    const [anterior] = await tx.select().from(emisionesDte).where(eq(emisionesDte.documentoVentaId, documentoId));
    if (anterior) {
      const cortada = anterior.estado === 'pendiente' && Date.now() - anterior.actualizadoEn.getTime() > MINUTOS_PENDIENTE * 60_000;
      if (!ESTADOS_REINTENTABLES.includes(anterior.estado) && !cortada) {
        throw new ErrorNegocio(
          anterior.estado === 'pendiente' ? 'El documento se está enviando. Espera unos minutos.' : 'El documento ya se emitió electrónicamente',
          409,
        );
      }
    }
    let folio: number | null = null;
    if (config.proveedor === 'simulado') {
      const [ultimo] = await tx
        .select({ folio: sql<number>`coalesce(max(${emisionesDte.folioDte}), 0)`.mapWith(Number) })
        .from(emisionesDte)
        .where(and(eq(emisionesDte.empresaId, empresaId), eq(emisionesDte.ambiente, ambiente), eq(emisionesDte.tipoDte, tipo)));
      folio = (ultimo?.folio ?? 0) + 1;
    }
    const valores = {
      proveedor: config.proveedor,
      ambiente,
      tipoDte: tipo,
      folioDte: folio,
      estado: 'pendiente' as const,
      trackId: null,
      mensaje: null,
      xmlDocumentoId: null,
      pdfDocumentoId: null,
      emitidoPor: usuarioId,
      actualizadoEn: new Date(),
    };
    if (anterior) {
      await tx.update(emisionesDte).set(valores).where(eq(emisionesDte.id, anterior.id));
      return { id: anterior.id, folio };
    }
    const [nueva] = await tx
      .insert(emisionesDte)
      .values({ empresaId, documentoVentaId: documentoId, ...valores })
      .returning({ id: emisionesDte.id });
    return { id: nueva!.id, folio };
  });

  // Paso 2: el proveedor arma, firma y envía (o la simulación genera el XML).
  const cliente = config.proveedor === 'simulado' ? clienteSimulado(async () => reserva.folio!) : fabricaLibreDte();
  let resultado;
  try {
    resultado = await cliente.emitir((folio) => armarDte(doc, tipo, config, folio, referencia), doc.empresa.rut);
  } catch (e) {
    const mensaje = e instanceof ErrorProveedorDte ? e.message : 'Error inesperado al emitir';
    await db
      .update(emisionesDte)
      .set({ estado: 'error', mensaje, folioDte: null, actualizadoEn: new Date() })
      .where(eq(emisionesDte.id, reserva.id));
    await registrarAuditoria({
      empresaId,
      usuarioId,
      accion: 'emitir_dte_error',
      entidad: 'documento_venta',
      entidadId: documentoId,
      detalle: { tipoDte: tipo, proveedor: config.proveedor, mensaje },
    });
    if (e instanceof ErrorProveedorDte) throw new ErrorNegocio(mensaje, 502);
    throw e;
  }

  // Paso 3: se guardan el folio, el estado y los archivos.
  await db.transaction(async (tx) => {
    const entidad = { entidad: 'documento_venta', entidadId: String(documentoId) };
    const xmlId = resultado.xml
      ? await guardarDocumento(tx, {
          empresaId,
          usuarioId,
          nombre: nombreArchivoDte(tipo, resultado.folio, 'xml'),
          tipoMime: 'application/xml',
          contenido: resultado.xml,
          categoria: 'dte',
          descripcion: `XML de ${NOMBRE_TIPO_DTE[tipo].toLowerCase()} N° ${resultado.folio}`,
          ...entidad,
        })
      : null;
    const pdfId = resultado.pdf
      ? await guardarDocumento(tx, {
          empresaId,
          usuarioId,
          nombre: nombreArchivoDte(tipo, resultado.folio, 'pdf'),
          tipoMime: 'application/pdf',
          contenido: resultado.pdf,
          categoria: 'dte',
          descripcion: `PDF de ${NOMBRE_TIPO_DTE[tipo].toLowerCase()} N° ${resultado.folio}`,
          ...entidad,
        })
      : null;
    await tx
      .update(emisionesDte)
      .set({
        folioDte: resultado.folio,
        estado: resultado.estado,
        trackId: resultado.trackId ?? null,
        mensaje: resultado.mensaje ?? null,
        xmlDocumentoId: xmlId,
        pdfDocumentoId: pdfId,
        actualizadoEn: new Date(),
      })
      .where(eq(emisionesDte.id, reserva.id));
    await registrarAuditoria(
      {
        empresaId,
        usuarioId,
        accion: 'emitir_dte',
        entidad: 'documento_venta',
        entidadId: documentoId,
        detalle: { tipoDte: tipo, folioDte: resultado.folio, estado: resultado.estado, proveedor: config.proveedor, trackId: resultado.trackId ?? null },
      },
      tx,
    );
  });
}

/** Pregunta al proveedor cómo va la revisión del SII y guarda el estado. */
export async function actualizarEstadoDte(db: Db, empresaId: number, usuarioId: number, documentoId: number) {
  const [emision] = await db
    .select({ e: emisionesDte, rut: sql<string>`(select rut from empresas where id = ${empresaId})` })
    .from(emisionesDte)
    .innerJoin(documentosVenta, eq(documentosVenta.id, emisionesDte.documentoVentaId))
    .where(and(eq(emisionesDte.documentoVentaId, documentoId), eq(emisionesDte.empresaId, empresaId)));
  if (!emision) throw new ErrorNegocio('El documento no se ha emitido electrónicamente', 404);
  const e = emision.e;
  if (!e.folioDte || e.estado === 'pendiente' || e.estado === 'error') {
    throw new ErrorNegocio('La emisión no terminó: vuelve a emitir el documento', 409);
  }
  if (e.proveedor !== 'simulado' && !proveedorDisponible(e.proveedor)) {
    throw new ErrorNegocio('El servidor no tiene las credenciales del proveedor', 409);
  }
  const cliente = e.proveedor === 'simulado' ? clienteSimulado(async () => e.folioDte!) : fabricaLibreDte();
  let resultado;
  try {
    resultado = await cliente.consultarEstado(e.tipoDte as TipoDte, e.folioDte, emision.rut, e.trackId);
  } catch (error) {
    if (error instanceof ErrorProveedorDte) throw new ErrorNegocio(error.message, 502);
    throw error;
  }
  await db
    .update(emisionesDte)
    .set({ estado: resultado.estado, mensaje: resultado.mensaje ?? e.mensaje, actualizadoEn: new Date() })
    .where(eq(emisionesDte.id, e.id));
  if (resultado.estado !== e.estado) {
    await registrarAuditoria({
      empresaId,
      usuarioId,
      accion: 'estado_dte',
      entidad: 'documento_venta',
      entidadId: documentoId,
      detalle: { antes: e.estado, ahora: resultado.estado },
    });
  }
}
