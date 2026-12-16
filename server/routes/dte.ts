import { Router } from 'express';
import { desc, eq } from 'drizzle-orm';
import { obtenerDb } from '../db/index.ts';
import { configuracionDte, documentosVenta, emisionesDte } from '../db/schema.ts';
import { requireRol } from '../middleware/auth.ts';
import { registrarAuditoria } from '../services/auditoria.ts';
import { obtenerConfiguracionDte, proveedorDisponible } from '../services/emisionDte.ts';
import { esEmpresaPractica } from '../services/practica.ts';
import { validar } from '../validar.ts';
import { PROVEEDORES_DTE, configuracionDteSchema } from '../../shared/dte.ts';

/** Facturación electrónica de la empresa activa: configuración y emisiones. */
export const rutasDte = Router();

/** Proveedores que el servidor puede usar. En una empresa de práctica, solo la simulación. */
async function disponiblesPara(empresaId: number) {
  if (await esEmpresaPractica(obtenerDb(), empresaId)) return ['simulado' as const];
  return PROVEEDORES_DTE.filter(proveedorDisponible);
}

rutasDte.get('/configuracion', async (req, res) => {
  const configuracion = await obtenerConfiguracionDte(obtenerDb(), req.empresaId!);
  res.json({
    configuracion,
    /** Proveedores que el servidor puede usar (los externos necesitan credenciales en .env). */
    disponibles: await disponiblesPara(req.empresaId!),
  });
});

rutasDte.put('/configuracion', requireRol('administrador'), async (req, res) => {
  const datos = validar(configuracionDteSchema, req.body, res);
  if (!datos) return;
  if (!(await disponiblesPara(req.empresaId!)).includes(datos.proveedor)) {
    const practica = await esEmpresaPractica(obtenerDb(), req.empresaId!);
    return res.status(409).json({
      error: practica ? 'En una empresa de práctica la facturación electrónica es solo simulada' : 'El servidor no tiene las credenciales de ese proveedor',
      campo: 'proveedor',
    });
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
  res.json({ configuracion: await obtenerConfiguracionDte(db, req.empresaId!), disponibles: await disponiblesPara(req.empresaId!) });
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
