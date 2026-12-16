import { Router, type NextFunction, type Request, type Response } from 'express';
import { and, desc, eq } from 'drizzle-orm';
import { z } from 'zod';
import { obtenerDb } from '../db/index.ts';
import { contratos, trabajadores, vacaciones } from '../db/schema.ts';
import { registrarAuditoria } from '../services/auditoria.ts';
import { enviarDocumento } from '../services/documentos.ts';
import { saldoVacaciones, type Trabajador } from '../services/rrhh.ts';
import { idDeRuta, validar } from '../validar.ts';
import { diasHabilesVacaciones, vacacionSchema } from '../../shared/rrhh.ts';
import {
  avisosVacacion,
  enviarComprobante,
  enviarPdfContrato,
  listarDocumentosTrabajador,
  PREFIJO_PRIVADO,
  seCruzaConOtras,
} from './rrhh.ts';
import { documentos } from '../db/schema.ts';

/**
 * Portal del trabajador: cada persona ve solo su ficha, sus documentos, sus contratos y sus
 * vacaciones, en la empresa activa. Sirve a cualquier usuario enlazado a una ficha, tenga el rol que tenga.
 */
export const rutasPortal = Router();

declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace Express {
    interface Request {
      trabajador?: Trabajador;
    }
  }
}

async function cargarFicha(req: Request, res: Response, next: NextFunction) {
  const [t] = await obtenerDb()
    .select()
    .from(trabajadores)
    .where(and(eq(trabajadores.empresaId, req.empresaId!), eq(trabajadores.usuarioId, req.usuarioId!)));
  if (!t) return res.status(404).json({ error: 'No tienes una ficha de trabajador en esta empresa' });
  req.trabajador = t;
  next();
}
rutasPortal.use(cargarFicha);

rutasPortal.get('/yo', async (req, res) => {
  const t = req.trabajador!;
  // Lo que la persona puede ver de su propia ficha (sin notas internas de RR.HH.).
  res.json({
    rut: t.rut,
    nombres: t.nombres,
    apellidoPaterno: t.apellidoPaterno,
    apellidoMaterno: t.apellidoMaterno,
    fechaNacimiento: t.fechaNacimiento,
    nacionalidad: t.nacionalidad,
    direccion: t.direccion,
    comuna: t.comuna,
    ciudad: t.ciudad,
    telefono: t.telefono,
    email: t.email,
    cargo: t.cargo,
    area: t.area,
    fechaIngreso: t.fechaIngreso,
    afp: t.afp,
    salud: t.salud,
    isapre: t.isapre,
    banco: t.banco,
    tipoCuentaBanco: t.tipoCuentaBanco,
    numeroCuentaBanco: t.numeroCuentaBanco,
    estado: t.estado,
    fechaTermino: t.fechaTermino,
    vacaciones: await saldoVacaciones(obtenerDb(), t),
  });
});

rutasPortal.get('/documentos', async (req, res) => {
  res.json(await listarDocumentosTrabajador(req.empresaId!, req.trabajador!.id, true));
});

rutasPortal.get('/documentos/:id', async (req, res) => {
  const id = idDeRuta(req.params.id);
  if (!id) return res.status(404).json({ error: 'Documento no encontrado' });
  const t = req.trabajador!;
  const [doc] = await obtenerDb().select({ categoria: documentos.categoria }).from(documentos).where(eq(documentos.id, id));
  if (!doc || doc.categoria.startsWith(PREFIJO_PRIVADO)) return res.status(404).json({ error: 'Documento no encontrado' });
  await enviarDocumento(obtenerDb(), res, t.empresaId, id, { entidad: 'trabajador', entidadId: String(t.id) });
});

/** Contratos vigentes o terminados (los borradores los ve solo RR.HH.). */
async function contratosDelTrabajador(t: Trabajador) {
  return obtenerDb()
    .select({
      id: contratos.id,
      tipo: contratos.tipo,
      estado: contratos.estado,
      fechaInicio: contratos.fechaInicio,
      fechaTermino: contratos.fechaTermino,
      cargo: contratos.cargo,
      tieneFirmado: contratos.documentoFirmadoId,
    })
    .from(contratos)
    .where(and(eq(contratos.empresaId, t.empresaId), eq(contratos.trabajadorId, t.id)))
    .orderBy(desc(contratos.fechaInicio))
    .then((lista) => lista.filter((c) => c.estado !== 'borrador').map((c) => ({ ...c, tieneFirmado: c.tieneFirmado !== null })));
}

rutasPortal.get('/contratos', async (req, res) => {
  res.json(await contratosDelTrabajador(req.trabajador!));
});

async function contratoPropio(req: Request, res: Response) {
  const id = idDeRuta(req.params.id);
  const t = req.trabajador!;
  const [c] = id
    ? await obtenerDb()
        .select()
        .from(contratos)
        .where(and(eq(contratos.id, id), eq(contratos.empresaId, t.empresaId), eq(contratos.trabajadorId, t.id)))
    : [];
  if (!c || c.estado === 'borrador') {
    res.status(404).json({ error: 'Contrato no encontrado' });
    return null;
  }
  return c;
}

rutasPortal.get('/contratos/:id/pdf', async (req, res) => {
  const c = await contratoPropio(req, res);
  if (c) await enviarPdfContrato(res, c);
});

rutasPortal.get('/contratos/:id/firmado', async (req, res) => {
  const c = await contratoPropio(req, res);
  if (!c) return;
  if (!c.documentoFirmadoId) return res.status(404).json({ error: 'El contrato no tiene versión firmada' });
  await enviarDocumento(obtenerDb(), res, c.empresaId, c.documentoFirmadoId, { entidad: 'trabajador', entidadId: String(c.trabajadorId) });
});

rutasPortal.get('/vacaciones', async (req, res) => {
  const t = req.trabajador!;
  const db = obtenerDb();
  const lista = await db
    .select({
      id: vacaciones.id,
      desde: vacaciones.desde,
      hasta: vacaciones.hasta,
      dias: vacaciones.dias,
      estado: vacaciones.estado,
      comentario: vacaciones.comentario,
      motivoResolucion: vacaciones.motivoResolucion,
      solicitadaEn: vacaciones.solicitadaEn,
    })
    .from(vacaciones)
    .where(and(eq(vacaciones.empresaId, t.empresaId), eq(vacaciones.trabajadorId, t.id)))
    .orderBy(desc(vacaciones.desde));
  res.json({ saldo: await saldoVacaciones(db, t), lista });
});

/** El trabajador pide vacaciones. No puede pedir más días que su saldo, contando lo que ya pidió. */
rutasPortal.post('/vacaciones', async (req, res) => {
  const t = req.trabajador!;
  const datos = validar(vacacionSchema, req.body, res);
  if (!datos) return;
  if (t.estado !== 'activo') return res.status(409).json({ error: 'Tu ficha está desvinculada' });
  if (datos.desde < t.fechaIngreso) return res.status(400).json({ error: 'Las vacaciones no pueden ser antes de tu ingreso', campo: 'desde' });
  const db = obtenerDb();
  const dias = diasHabilesVacaciones(datos.desde, datos.hasta);
  const saldo = await saldoVacaciones(db, t);
  const disponible = saldo.saldo - saldo.pendientes;
  if (dias > disponible) {
    return res.status(409).json({
      error: `Pides ${String(dias).replace('.', ',')} días y tienes ${String(Math.max(disponible, 0)).replace('.', ',')} disponibles. Si necesitas adelantar días, habla con Recursos humanos.`,
      campo: 'hasta',
    });
  }
  if (await seCruzaConOtras(t.id, datos.desde, datos.hasta)) {
    return res.status(409).json({ error: 'Se cruza con otras vacaciones que ya pediste', campo: 'desde' });
  }
  const [v] = await db
    .insert(vacaciones)
    .values({
      empresaId: t.empresaId,
      trabajadorId: t.id,
      desde: datos.desde,
      hasta: datos.hasta,
      dias,
      comentario: datos.comentario,
      solicitadaPor: req.usuarioId,
    })
    .returning({ id: vacaciones.id });
  await registrarAuditoria({
    empresaId: req.empresaId,
    usuarioId: req.usuarioId,
    accion: 'solicitar',
    entidad: 'vacacion',
    entidadId: v!.id,
    detalle: { trabajador: t.id, desde: datos.desde, hasta: datos.hasta, dias, desde_portal: true },
  });
  res.status(201).json({ id: v!.id, dias, avisos: avisosVacacion(datos.desde, datos.hasta) });
});

/** Calcula los días hábiles de un rango, para mostrarlos antes de pedir. */
rutasPortal.get('/vacaciones/dias', (req, res) => {
  const datos = validar(z.object({ desde: z.string(), hasta: z.string() }), req.query, res);
  if (!datos) return;
  const r = vacacionSchema.safeParse({ desde: datos.desde, hasta: datos.hasta });
  if (!r.success) return res.json({ dias: 0, avisos: [] });
  res.json({ dias: diasHabilesVacaciones(r.data.desde, r.data.hasta), avisos: avisosVacacion(r.data.desde, r.data.hasta) });
});

async function vacacionPropia(req: Request, res: Response) {
  const id = idDeRuta(req.params.id);
  const t = req.trabajador!;
  const [v] = id
    ? await obtenerDb()
        .select()
        .from(vacaciones)
        .where(and(eq(vacaciones.id, id), eq(vacaciones.empresaId, t.empresaId), eq(vacaciones.trabajadorId, t.id)))
    : [];
  if (!v) res.status(404).json({ error: 'Vacaciones no encontradas' });
  return v ?? null;
}

/** El trabajador puede retirar una solicitud que aún no se resuelve. */
rutasPortal.post('/vacaciones/:id/anular', async (req, res) => {
  const v = await vacacionPropia(req, res);
  if (!v) return;
  if (v.estado !== 'solicitada') return res.status(409).json({ error: 'Solo puedes retirar una solicitud pendiente. Para cambiar unas aprobadas, habla con Recursos humanos.' });
  await obtenerDb().update(vacaciones).set({ estado: 'anulada', resueltaPor: req.usuarioId, resueltaEn: new Date() }).where(eq(vacaciones.id, v.id));
  await registrarAuditoria({ empresaId: req.empresaId, usuarioId: req.usuarioId, accion: 'anular', entidad: 'vacacion', entidadId: v.id, detalle: { desde_portal: true } });
  res.json({ id: v.id, estado: 'anulada' });
});

rutasPortal.get('/vacaciones/:id/comprobante', async (req, res) => {
  const v = await vacacionPropia(req, res);
  if (v) await enviarComprobante(res, v);
});
