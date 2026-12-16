import { Router } from 'express';
import { desc, eq } from 'drizzle-orm';
import { obtenerDb } from '../db/index.ts';
import { configuracionDte, documentosVenta, emisionesDte } from '../db/schema.ts';
import { requireRol } from '../middleware/auth.ts';
import { registrarAuditoria } from '../services/auditoria.ts';
import { obtenerConfiguracionDte, proveedorDisponible } from '../services/emisionDte.ts';
import { validar } from '../validar.ts';
import { PROVEEDORES_DTE, configuracionDteSchema } from '../../shared/dte.ts';

/** Facturación electrónica de la empresa activa: configuración y emisiones. */
export const rutasDte = Router();

rutasDte.get('/configuracion', async (req, res) => {
  const configuracion = await obtenerConfiguracionDte(obtenerDb(), req.empresaId!);
  res.json({
    configuracion,
    /** Proveedores que el servidor puede usar (los externos necesitan credenciales en .env). */
    disponibles: PROVEEDORES_DTE.filter(proveedorDisponible),
  });
});

rutasDte.put('/configuracion', requireRol('administrador'), async (req, res) => {
  const datos = validar(configuracionDteSchema, req.body, res);
  if (!datos) return;
  if (!proveedorDisponible(datos.proveedor)) {
    return res.status(409).json({ error: 'El servidor no tiene las credenciales de ese proveedor', campo: 'proveedor' });
  }
  const db = obtenerDb();
  const valores = { ...datos, actualizadoPor: req.usuarioId!, actualizadoEn: new Date() };
  await db
    .insert(configuracionDte)
    .values({ empresaId: req.empresaId!, ...valores })
    .onConflictDoUpdate({ target: configuracionDte.empresaId, set: valores });
  await registrarAuditoria({
    empresaId: req.empresaId,
    usuarioId: req.usuarioId,
    accion: 'configurar_dte',
    entidad: 'empresa',
    entidadId: req.empresaId!,
    detalle: datos,
  });
  res.json({ configuracion: await obtenerConfiguracionDte(db, req.empresaId!), disponibles: PROVEEDORES_DTE.filter(proveedorDisponible) });
});

/** Últimas emisiones, con el documento interno al que pertenecen. */
rutasDte.get('/emisiones', async (req, res) => {
  const lista = await obtenerDb()
    .select({
      documentoId: emisionesDte.documentoVentaId,
      tipo: documentosVenta.tipo,
      folio: documentosVenta.folio,
      fecha: documentosVenta.fecha,
      clienteRazonSocial: documentosVenta.clienteRazonSocial,
      total: documentosVenta.total,
      proveedor: emisionesDte.proveedor,
      ambiente: emisionesDte.ambiente,
      tipoDte: emisionesDte.tipoDte,
      folioDte: emisionesDte.folioDte,
      estado: emisionesDte.estado,
      mensaje: emisionesDte.mensaje,
      actualizadoEn: emisionesDte.actualizadoEn,
    })
    .from(emisionesDte)
    .innerJoin(documentosVenta, eq(documentosVenta.id, emisionesDte.documentoVentaId))
    .where(eq(emisionesDte.empresaId, req.empresaId!))
    .orderBy(desc(emisionesDte.actualizadoEn))
    .limit(500);
  res.json(lista);
});
