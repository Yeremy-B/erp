import { Router } from 'express';
import { and, eq, ne } from 'drizzle-orm';
import { obtenerDb } from '../db/index.ts';
import { empresas } from '../db/schema.ts';
import { requireRol } from '../middleware/auth.ts';
import { registrarAuditoria } from '../services/auditoria.ts';
import { validar } from '../validar.ts';
import { empresaSchema } from '../../shared/validacion.ts';
import { normalizarRut } from '../../shared/rut.ts';

/** Datos de la empresa activa. Se monta después de requireAuth y requireEmpresa. */
export const rutasEmpresa = Router();

const columnas = {
  id: empresas.id,
  rut: empresas.rut,
  razonSocial: empresas.razonSocial,
  giro: empresas.giro,
  direccion: empresas.direccion,
  comuna: empresas.comuna,
  ciudad: empresas.ciudad,
  email: empresas.email,
  telefono: empresas.telefono,
};

rutasEmpresa.get('/', async (req, res) => {
  const [empresa] = await obtenerDb().select(columnas).from(empresas).where(eq(empresas.id, req.empresaId!));
  if (!empresa) return res.status(404).json({ error: 'Empresa no encontrada' });
  res.json(empresa);
});

rutasEmpresa.put('/', requireRol('administrador'), async (req, res) => {
  const datos = validar(empresaSchema, req.body, res);
  if (!datos) return;
  const db = obtenerDb();
  const rut = normalizarRut(datos.rut);

  const [otra] = await db
    .select({ id: empresas.id })
    .from(empresas)
    .where(and(eq(empresas.rut, rut), ne(empresas.id, req.empresaId!)));
  if (otra) return res.status(409).json({ error: 'Ya existe otra empresa con ese RUT', campo: 'rut' });

  const [antes] = await db.select(columnas).from(empresas).where(eq(empresas.id, req.empresaId!));
  const [despues] = await db
    .update(empresas)
    .set({ ...datos, rut })
    .where(eq(empresas.id, req.empresaId!))
    .returning(columnas);

  await registrarAuditoria({
    empresaId: req.empresaId,
    usuarioId: req.usuarioId,
    accion: 'editar',
    entidad: 'empresa',
    entidadId: req.empresaId,
    detalle: { antes, despues },
  });
  res.json(despues);
});
