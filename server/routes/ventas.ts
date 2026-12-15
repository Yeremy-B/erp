import { Router } from 'express';
import { and, desc, eq, gte, ilike, lte, or, sql, type SQL } from 'drizzle-orm';
import { obtenerDb } from '../db/index.ts';
import { documentos, documentosContenido, documentosVenta, emisionesDte } from '../db/schema.ts';
import { registrarAuditoria } from '../services/auditoria.ts';
import { crearXlsx, enviarXlsx, hoyEnChile } from '../services/excel.ts';
import {
  ErrorNegocio,
  eliminarCobroVenta,
  emitirDocumentoVenta,
  obtenerDocumentoVenta,
  registrarCobroVenta,
  saldoVenta,
} from '../services/ventas.ts';
import { pdfDocumentoVenta } from '../services/pdfVenta.ts';
import { actualizarEstadoDte, emitirDte } from '../services/emisionDte.ts';
import { enviarArchivo } from '../services/documentos.ts';
import { idDeRuta, validar } from '../validar.ts';
import { formatearRut } from '../../shared/rut.ts';
import { esFechaIso, formatearDia } from '../../shared/formato.ts';
import {
  NOMBRE_DOCUMENTO_VENTA,
  TIPOS_DOCUMENTO_VENTA,
  cobroVentaSchema,
  documentoVentaSchema,
  type TipoDocumentoVenta,
} from '../../shared/ventas.ts';

/**
 * Ventas de la empresa activa. Todos los roles las ven. Emiten administración y ventas;
 * contabilidad además puede emitir notas de crédito. Los cobros los registran todos los roles;
 * borrar un cobro mal ingresado es de administración y contabilidad.
 */
export const rutasVentas = Router();

const columnasLista = {
  id: documentosVenta.id,
  tipo: documentosVenta.tipo,
  folio: documentosVenta.folio,
  estado: documentosVenta.estado,
  fecha: documentosVenta.fecha,
  fechaVencimiento: documentosVenta.fechaVencimiento,
  terceroId: documentosVenta.terceroId,
  clienteRut: documentosVenta.clienteRut,
  clienteRazonSocial: documentosVenta.clienteRazonSocial,
  neto: documentosVenta.neto,
  exento: documentosVenta.exento,
  iva: documentosVenta.iva,
  total: documentosVenta.total,
  referenciaId: documentosVenta.referenciaId,
  /** Por cobrar, solo en facturas emitidas. */
  saldo: saldoVenta,
  // Las subconsultas se escriben a mano para que "id" quede amarrado a documentos_venta (ver compras.ts).
  folioDte: sql<number | null>`(select e.folio_dte from emisiones_dte e where e.documento_venta_id = "documentos_venta"."id")`,
  estadoDte: sql<string | null>`(select e.estado::text from emisiones_dte e where e.documento_venta_id = "documentos_venta"."id")`,
};

function texto(valor: unknown): string | undefined {
  return typeof valor === 'string' && valor.trim() ? valor.trim().slice(0, 100) : undefined;
}

function filtrosDeConsulta(empresaId: number, q: Record<string, unknown>): SQL[] | string {
  const filtros: SQL[] = [eq(documentosVenta.empresaId, empresaId)];
  const tipo = texto(q.tipo);
  if (tipo) {
    if (!TIPOS_DOCUMENTO_VENTA.includes(tipo as TipoDocumentoVenta)) return 'Tipo de documento no válido';
    filtros.push(eq(documentosVenta.tipo, tipo as TipoDocumentoVenta));
  }
  const desde = texto(q.desde);
  const hasta = texto(q.hasta);
  if (desde) {
    if (!esFechaIso(desde)) return 'La fecha desde no es válida';
    filtros.push(gte(documentosVenta.fecha, desde));
  }
  if (hasta) {
    if (!esFechaIso(hasta)) return 'La fecha hasta no es válida';
    filtros.push(lte(documentosVenta.fecha, hasta));
  }
  const terceroId = idDeRuta(q.terceroId);
  if (terceroId) filtros.push(eq(documentosVenta.terceroId, terceroId));
  const buscar = texto(q.buscar);
  if (buscar) {
    const patron = `%${buscar.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
    const condiciones = [ilike(documentosVenta.clienteRazonSocial, patron), ilike(documentosVenta.clienteRut, patron)];
    if (/^\d{1,9}$/.test(buscar)) condiciones.push(eq(documentosVenta.folio, Number(buscar)));
    filtros.push(or(...condiciones)!);
  }
  return filtros;
}

rutasVentas.get('/', async (req, res) => {
  const filtros = filtrosDeConsulta(req.empresaId!, req.query);
  if (typeof filtros === 'string') return res.status(400).json({ error: filtros });
  const lista = await obtenerDb()
    .select(columnasLista)
    .from(documentosVenta)
    .where(and(...filtros))
    .orderBy(desc(documentosVenta.fecha), desc(documentosVenta.id))
    .limit(1000);
  res.json(lista);
});

/**
 * Listado a Excel. Las notas de crédito van en negativo, para que la suma de la columna
 * dé la venta real. Las cotizaciones y los documentos anulados no suman.
 */
rutasVentas.get('/exportar', async (req, res) => {
  const filtros = filtrosDeConsulta(req.empresaId!, req.query);
  if (typeof filtros === 'string') return res.status(400).json({ error: filtros });
  const lista = await obtenerDb()
    .select(columnasLista)
    .from(documentosVenta)
    .where(and(...filtros))
    .orderBy(documentosVenta.fecha, documentosVenta.tipo, documentosVenta.folio)
    .limit(20000);
  const columnas = [
    { titulo: 'Fecha', ancho: 12 },
    { titulo: 'Documento', ancho: 16 },
    { titulo: 'Folio', ancho: 8 },
    { titulo: 'RUT', ancho: 14 },
    { titulo: 'Cliente', ancho: 36 },
    { titulo: 'Neto', ancho: 14, formato: '#,##0' },
    { titulo: 'Exento', ancho: 14, formato: '#,##0' },
    { titulo: 'IVA', ancho: 14, formato: '#,##0' },
    { titulo: 'Total', ancho: 14, formato: '#,##0' },
    { titulo: 'Estado', ancho: 10 },
  ];
  const filas = lista.map((d) => {
    const signo = d.tipo === 'nota_credito' ? -1 : 1;
    return [
      formatearDia(d.fecha),
      NOMBRE_DOCUMENTO_VENTA[d.tipo],
      d.folio,
      d.clienteRut ? formatearRut(d.clienteRut) : '',
      d.clienteRazonSocial ?? '',
      signo * d.neto,
      signo * d.exento,
      signo * d.iva,
      signo * d.total,
      d.estado === 'anulado' ? 'Anulado' : 'Emitido',
    ];
  });
  enviarXlsx(res, `ventas-${hoyEnChile()}.xlsx`, await crearXlsx('Ventas', columnas, filas));
});

rutasVentas.get('/:id', async (req, res) => {
  const id = idDeRuta(req.params.id);
  if (!id) return res.status(400).json({ error: 'Documento no válido' });
  const doc = await obtenerDocumentoVenta(obtenerDb(), req.empresaId!, id);
  if (!doc) return res.status(404).json({ error: 'Documento no encontrado' });
  res.json(doc);
});

/** PDF generado desde los datos guardados. Se muestra en el navegador y se puede descargar. */
rutasVentas.get('/:id/pdf', async (req, res) => {
  const id = idDeRuta(req.params.id);
  if (!id) return res.status(400).json({ error: 'Documento no válido' });
  const doc = await obtenerDocumentoVenta(obtenerDb(), req.empresaId!, id);
  if (!doc) return res.status(404).json({ error: 'Documento no encontrado' });
  const pdf = await pdfDocumentoVenta(doc);
  const nombre = `${NOMBRE_DOCUMENTO_VENTA[doc.tipo].toLowerCase().replace(/ /g, '-')}-${doc.folio}.pdf`;
  res.setHeader('Content-Type', 'application/pdf');
  res.setHeader('Content-Length', String(pdf.length));
  res.setHeader('Cache-Control', 'private, no-store');
  res.attachment(nombre);
  if (req.query.ver === '1') {
    res.setHeader('Content-Disposition', String(res.getHeader('Content-Disposition')).replace(/^attachment/, 'inline'));
  }
  res.send(pdf);
});

rutasVentas.post('/', async (req, res) => {
  const datos = validar(documentoVentaSchema, req.body, res);
  if (!datos) return;
  const rol = req.rol!;
  const puede = rol === 'administrador' || rol === 'ventas' || (rol === 'contabilidad' && datos.tipo === 'nota_credito');
  if (!puede) return res.status(403).json({ error: 'Tu rol no puede emitir este documento' });
  try {
    const id = await obtenerDb().transaction((tx) => emitirDocumentoVenta(tx, req.empresaId!, req.usuarioId!, datos));
    res.status(201).json(await obtenerDocumentoVenta(obtenerDb(), req.empresaId!, id));
  } catch (e) {
    if (e instanceof ErrorNegocio) return res.status(e.estado).json({ error: e.message, campo: e.campo });
    throw e;
  }
});

/** Solo las cotizaciones se anulan. Una factura o boleta se corrige con nota de crédito. */
rutasVentas.post('/:id/anular', async (req, res) => {
  if (req.rol !== 'administrador' && req.rol !== 'ventas') {
    return res.status(403).json({ error: 'Tu rol no puede anular documentos' });
  }
  const id = idDeRuta(req.params.id);
  if (!id) return res.status(400).json({ error: 'Documento no válido' });
  const db = obtenerDb();
  const [doc] = await db
    .select({ tipo: documentosVenta.tipo, estado: documentosVenta.estado, folio: documentosVenta.folio })
    .from(documentosVenta)
    .where(and(eq(documentosVenta.id, id), eq(documentosVenta.empresaId, req.empresaId!)));
  if (!doc) return res.status(404).json({ error: 'Documento no encontrado' });
  if (doc.tipo !== 'cotizacion') {
    return res.status(409).json({ error: 'Solo se anulan cotizaciones. Para corregir una factura o boleta, emite una nota de crédito.' });
  }
  const [anulado] = await db
    .update(documentosVenta)
    .set({ estado: 'anulado', anuladoPor: req.usuarioId!, anuladoEn: new Date() })
    .where(and(eq(documentosVenta.id, id), eq(documentosVenta.estado, 'emitido')))
    .returning({ id: documentosVenta.id });
  if (!anulado) return res.status(409).json({ error: 'La cotización ya estaba anulada' });
  await registrarAuditoria({
    empresaId: req.empresaId,
    usuarioId: req.usuarioId,
    accion: 'anular',
    entidad: 'documento_venta',
    entidadId: id,
    detalle: { tipo: doc.tipo, folio: doc.folio },
  });
  res.json(await obtenerDocumentoVenta(db, req.empresaId!, id));
});

rutasVentas.post('/:id/cobros', async (req, res) => {
  const id = idDeRuta(req.params.id);
  if (!id) return res.status(400).json({ error: 'Documento no válido' });
  const datos = validar(cobroVentaSchema, req.body, res);
  if (!datos) return;
  try {
    await obtenerDb().transaction((tx) => registrarCobroVenta(tx, req.empresaId!, req.usuarioId!, id, datos));
    res.status(201).json(await obtenerDocumentoVenta(obtenerDb(), req.empresaId!, id));
  } catch (e) {
    if (e instanceof ErrorNegocio) return res.status(e.estado).json({ error: e.message, campo: e.campo });
    throw e;
  }
});

rutasVentas.delete('/:id/cobros/:cobroId', async (req, res) => {
  if (req.rol !== 'administrador' && req.rol !== 'contabilidad') {
    return res.status(403).json({ error: 'Tu rol no puede eliminar cobros' });
  }
  const id = idDeRuta(req.params.id);
  const cobroId = idDeRuta(req.params.cobroId);
  if (!id || !cobroId) return res.status(400).json({ error: 'Cobro no válido' });
  try {
    await obtenerDb().transaction((tx) => eliminarCobroVenta(tx, req.empresaId!, req.usuarioId!, id, cobroId));
    res.json(await obtenerDocumentoVenta(obtenerDb(), req.empresaId!, id));
  } catch (e) {
    if (e instanceof ErrorNegocio) return res.status(e.estado).json({ error: e.message, campo: e.campo });
    throw e;
  }
});

/** Emite el documento ante el SII por medio del proveedor configurado (o en la simulación). */
rutasVentas.post('/:id/dte', async (req, res) => {
  const rol = req.rol!;
  if (rol !== 'administrador' && rol !== 'ventas' && rol !== 'contabilidad') {
    return res.status(403).json({ error: 'Tu rol no puede emitir documentos electrónicos' });
  }
  const id = idDeRuta(req.params.id);
  if (!id) return res.status(400).json({ error: 'Documento no válido' });
  try {
    await emitirDte(obtenerDb(), req.empresaId!, req.usuarioId!, id);
  } catch (e) {
    if (e instanceof ErrorNegocio) return res.status(e.estado).json({ error: e.message, campo: e.campo });
    throw e;
  }
  res.status(201).json(await obtenerDocumentoVenta(obtenerDb(), req.empresaId!, id));
});

rutasVentas.post('/:id/dte/estado', async (req, res) => {
  const id = idDeRuta(req.params.id);
  if (!id) return res.status(400).json({ error: 'Documento no válido' });
  try {
    await actualizarEstadoDte(obtenerDb(), req.empresaId!, req.usuarioId!, id);
  } catch (e) {
    if (e instanceof ErrorNegocio) return res.status(e.estado).json({ error: e.message, campo: e.campo });
    throw e;
  }
  res.json(await obtenerDocumentoVenta(obtenerDb(), req.empresaId!, id));
});

/** XML o PDF que dejó la emisión electrónica. */
rutasVentas.get('/:id/dte/:archivo', async (req, res) => {
  const id = idDeRuta(req.params.id);
  const archivo = req.params.archivo;
  if (!id || (archivo !== 'xml' && archivo !== 'pdf')) return res.status(400).json({ error: 'Archivo no válido' });
  const columna = archivo === 'xml' ? emisionesDte.xmlDocumentoId : emisionesDte.pdfDocumentoId;
  const [fila] = await obtenerDb()
    .select({ nombre: documentos.nombre, tipoMime: documentos.tipoMime, contenido: documentosContenido.contenido })
    .from(emisionesDte)
    .innerJoin(documentos, eq(documentos.id, columna))
    .innerJoin(documentosContenido, eq(documentosContenido.documentoId, documentos.id))
    .where(and(eq(emisionesDte.documentoVentaId, id), eq(emisionesDte.empresaId, req.empresaId!)));
  if (!fila) return res.status(404).json({ error: 'Archivo no encontrado' });
  enviarArchivo(res, fila.nombre, fila.tipoMime, fila.contenido);
});
