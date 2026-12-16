import { Router } from 'express';
import bcrypt from 'bcryptjs';
import { and, eq, sql } from 'drizzle-orm';
import { obtenerDb } from '../db/index.ts';
import { empresas, usuarioEmpresa, usuarios } from '../db/schema.ts';
import { requireAuth } from '../middleware/auth.ts';
import { registrarAuditoria } from '../services/auditoria.ts';
import { armarSesion, borrarCookie, empresasDelUsuario, guardarCookie } from '../services/sesion.ts';
import { validar } from '../validar.ts';
import {
  cambiarPasswordSchema,
  configuracionInicialSchema,
  loginSchema,
} from '../../shared/validacion.ts';
import { normalizarRut } from '../../shared/rut.ts';
import { idDeRuta } from '../validar.ts';

export const rutasAuth = Router();

const COSTO_BCRYPT = 12;
// Hash de relleno: se compara igual cuando el email no existe, para no revelar qué emails hay.
const HASH_RELLENO = bcrypt.hashSync('relleno-no-usar', COSTO_BCRYPT);

/** Primer uso: crea el primer administrador y su empresa. Solo funciona si no hay usuarios. */
rutasAuth.post('/configuracion-inicial', async (req, res) => {
  const datos = validar(configuracionInicialSchema, req.body, res);
  if (!datos) return;

  const passwordHash = await bcrypt.hash(datos.password, COSTO_BCRYPT);
  const resultado = await obtenerDb().transaction(async (tx) => {
    // Bloqueo para que dos peticiones a la vez no creen dos "primeros" administradores.
    await tx.execute(sql`select pg_advisory_xact_lock(424242)`);
    const [fila] = await tx.select({ total: sql<number>`count(*)::int` }).from(usuarios);
    if ((fila?.total ?? 0) > 0) return null;

    const [empresa] = await tx
      .insert(empresas)
      .values({ ...datos.empresa, rut: normalizarRut(datos.empresa.rut) })
      .returning({ id: empresas.id });
    const [usuario] = await tx
      .insert(usuarios)
      .values({ nombre: datos.nombre, email: datos.email, passwordHash })
      .returning({ id: usuarios.id });
    if (!empresa || !usuario) throw new Error('No se pudo crear la configuración inicial');
    await tx.insert(usuarioEmpresa).values({ usuarioId: usuario.id, empresaId: empresa.id, rol: 'administrador' });
    await registrarAuditoria(
      { empresaId: empresa.id, usuarioId: usuario.id, accion: 'configuracion_inicial', entidad: 'empresa', entidadId: empresa.id },
      tx,
    );
    return { usuarioId: usuario.id, empresaId: empresa.id };
  });

  if (!resultado) return res.status(409).json({ error: 'El sistema ya tiene usuarios. Inicia sesión.' });
  guardarCookie(res, { sub: resultado.usuarioId, emp: resultado.empresaId });
  res.status(201).json(await armarSesion(resultado.usuarioId, resultado.empresaId));
});

rutasAuth.post('/login', async (req, res) => {
  const datos = validar(loginSchema, req.body, res);
  if (!datos) return;

  const [usuario] = await obtenerDb().select().from(usuarios).where(eq(usuarios.email, datos.email));
  const correcta = await bcrypt.compare(datos.password, usuario?.passwordHash ?? HASH_RELLENO);
  if (!usuario || !correcta) {
    await registrarAuditoria({ accion: 'login_fallido', entidad: 'usuario', detalle: { email: datos.email } });
    return res.status(401).json({ error: 'Email o contraseña incorrectos' });
  }

  const lista = await empresasDelUsuario(usuario.id);
  // El profesor puede entrar aunque todavía no haya empresas de práctica.
  if (lista.length === 0 && !usuario.esProfesor) {
    return res.status(403).json({ error: 'Tu usuario no está activo en ninguna empresa' });
  }
  // Con una sola empresa propia, entra directo a ella. Las empresas de práctica que solo
  // revisa no cuentan: el profesor parte en el panel del modo práctica.
  const propias = lista.filter((e) => !e.soloLectura);
  const empresaId = propias.length === 1 ? propias[0]!.id : null;
  guardarCookie(res, { sub: usuario.id, emp: empresaId });
  await registrarAuditoria({ empresaId, usuarioId: usuario.id, accion: 'login', entidad: 'usuario', entidadId: usuario.id });
  res.json(await armarSesion(usuario.id, empresaId));
});

rutasAuth.post('/logout', (_req, res) => {
  borrarCookie(res);
  res.status(204).end();
});

rutasAuth.get('/sesion', requireAuth, async (req, res) => {
  const sesion = await armarSesion(req.usuarioId!, req.tokenEmpresa ?? null);
  if (!sesion) return res.status(401).json({ error: 'Debes iniciar sesión' });
  res.json(sesion);
});

/** Cambia la empresa activa, solo a una en que el usuario esté activo. */
rutasAuth.post('/empresa', requireAuth, async (req, res) => {
  const empresaId = idDeRuta(req.body?.empresaId);
  if (!empresaId) return res.status(400).json({ error: 'Empresa no válida' });
  const lista = await empresasDelUsuario(req.usuarioId!);
  if (!lista.some((e) => e.id === empresaId)) {
    return res.status(403).json({ error: 'No tienes acceso a esta empresa' });
  }
  guardarCookie(res, { sub: req.usuarioId!, emp: empresaId });
  res.json(await armarSesion(req.usuarioId!, empresaId));
});

rutasAuth.post('/cambiar-password', requireAuth, async (req, res) => {
  const datos = validar(cambiarPasswordSchema, req.body, res);
  if (!datos) return;
  const db = obtenerDb();
  const [usuario] = await db.select().from(usuarios).where(eq(usuarios.id, req.usuarioId!));
  if (!usuario || !(await bcrypt.compare(datos.actual, usuario.passwordHash))) {
    return res.status(400).json({ error: 'La contraseña actual no es correcta', campo: 'actual' });
  }
  if (datos.actual === datos.nueva) {
    return res.status(400).json({ error: 'La nueva contraseña debe ser distinta de la actual', campo: 'nueva' });
  }
  await db
    .update(usuarios)
    .set({ passwordHash: await bcrypt.hash(datos.nueva, COSTO_BCRYPT), debeCambiarPassword: false })
    .where(and(eq(usuarios.id, usuario.id)));
  await registrarAuditoria({
    empresaId: req.tokenEmpresa ?? null,
    usuarioId: usuario.id,
    accion: 'cambio_password',
    entidad: 'usuario',
    entidadId: usuario.id,
  });
  res.json(await armarSesion(usuario.id, req.tokenEmpresa ?? null));
});
