import { Router, type Request, type Response } from 'express';
import crypto from 'node:crypto';
import bcrypt from 'bcryptjs';
import { and, desc, eq } from 'drizzle-orm';
import { obtenerDb } from '../db/index.ts';
import { empresas, revisionesPractica, usuarioEmpresa, usuarios, documentosCompra, documentosVenta } from '../db/schema.ts';
import { registrarAuditoria } from '../services/auditoria.ts';
import { ErrorNegocio } from '../services/errores.ts';
import {
  crearEmpresaPractica,
  listarEmpresasPractica,
  permisosPractica,
  reiniciarEmpresaPractica,
  revisarCaso,
} from '../services/practica.ts';
import { idDeRuta, validar } from '../validar.ts';
import { nuevoProfesorSchema, nuevosAlumnosSchema, revisionPracticaSchema } from '../../shared/validacion.ts';
import type { RevisionPractica } from '../../shared/tipos.ts';

/**
 * Modo práctica. Se monta solo con requireAuth: estas rutas no dependen de la empresa activa,
 * porque el profesor y quien administra trabajan sobre todas las empresas de práctica.
 */
export const rutasPractica = Router();

function passwordTemporal(): string {
  return crypto.randomBytes(9).toString('base64url');
}

async function exigir(req: Request, res: Response, que: 'gestor' | 'revisa') {
  const permisos = await permisosPractica(obtenerDb(), req.usuarioId!);
  if (!permisos[que]) {
    res.status(403).json({
      error: que === 'gestor' ? 'Solo quien administra el sistema puede hacer esto' : 'Solo el profesor puede revisar las empresas de práctica',
    });
    return null;
  }
  return permisos;
}

/** La empresa de práctica, o null si no existe. */
async function empresaPractica(id: number) {
  const [empresa] = await obtenerDb().select().from(empresas).where(and(eq(empresas.id, id), eq(empresas.esPractica, true)));
  return empresa ?? null;
}

/** True si el usuario es miembro activo de la empresa (el alumno o alguien que él agregó). */
async function esMiembro(usuarioId: number, empresaId: number, rol?: 'administrador') {
  const [v] = await obtenerDb()
    .select({ rol: usuarioEmpresa.rol })
    .from(usuarioEmpresa)
    .where(and(eq(usuarioEmpresa.usuarioId, usuarioId), eq(usuarioEmpresa.empresaId, empresaId), eq(usuarioEmpresa.activo, true)));
  return Boolean(v && (!rol || v.rol === rol));
}

rutasPractica.get('/empresas', async (req, res) => {
  if (!(await exigir(req, res, 'revisa'))) return;
  res.json(await listarEmpresasPractica(obtenerDb()));
});

/** Revisión automática del caso de noviembre. El alumno ve qué está bien, sin las cifras esperadas. */
rutasPractica.get('/empresas/:id/avance', async (req, res) => {
  const id = idDeRuta(req.params.id);
  if (!id || !(await empresaPractica(id))) return res.status(404).json({ error: 'Empresa de práctica no encontrada' });
  const permisos = await permisosPractica(obtenerDb(), req.usuarioId!);
  const miembro = await esMiembro(req.usuarioId!, id);
  if (!permisos.revisa && !miembro) return res.status(403).json({ error: 'No tienes acceso a esta empresa' });
  const avance = await revisarCaso(obtenerDb(), id);
  if (!permisos.revisa) avance.puntos = avance.puntos.map((p) => ({ ...p, esperado: '' }));
  res.json(avance);
});

rutasPractica.get('/empresas/:id/revisiones', async (req, res) => {
  const id = idDeRuta(req.params.id);
  if (!id || !(await empresaPractica(id))) return res.status(404).json({ error: 'Empresa de práctica no encontrada' });
  const permisos = await permisosPractica(obtenerDb(), req.usuarioId!);
  if (!permisos.revisa && !(await esMiembro(req.usuarioId!, id))) return res.status(403).json({ error: 'No tienes acceso a esta empresa' });
  const lista: RevisionPractica[] = (
    await obtenerDb()
      .select({
        id: revisionesPractica.id,
        nota: revisionesPractica.nota,
        comentario: revisionesPractica.comentario,
        creadaEn: revisionesPractica.creadaEn,
        profesor: usuarios.nombre,
      })
      .from(revisionesPractica)
      .leftJoin(usuarios, eq(usuarios.id, revisionesPractica.profesorId))
      .where(eq(revisionesPractica.empresaId, id))
      .orderBy(desc(revisionesPractica.creadaEn))
  ).map((r) => ({ id: r.id, nota: r.nota, comentario: r.comentario, fecha: r.creadaEn.toISOString(), profesor: r.profesor }));
  res.json(lista);
});

rutasPractica.post('/empresas/:id/revisiones', async (req, res) => {
  if (!(await exigir(req, res, 'revisa'))) return;
  const id = idDeRuta(req.params.id);
  if (!id || !(await empresaPractica(id))) return res.status(404).json({ error: 'Empresa de práctica no encontrada' });
  const datos = validar(revisionPracticaSchema, req.body, res);
  if (!datos) return;
  const [creada] = await obtenerDb()
    .insert(revisionesPractica)
    .values({ empresaId: id, profesorId: req.usuarioId!, nota: datos.nota, comentario: datos.comentario })
    .returning();
  await registrarAuditoria({ empresaId: id, usuarioId: req.usuarioId, accion: 'revisar', entidad: 'empresa_practica', entidadId: id, detalle: { nota: datos.nota } });
  res.status(201).json({ id: creada!.id, nota: creada!.nota, comentario: creada!.comentario, fecha: creada!.creadaEn.toISOString() });
});

/** Deja la empresa como al principio. Lo puede hacer el alumno (administrador de ella) o quien administra el sistema. */
rutasPractica.post('/empresas/:id/reiniciar', async (req, res) => {
  const id = idDeRuta(req.params.id);
  if (!id || !(await empresaPractica(id))) return res.status(404).json({ error: 'Empresa de práctica no encontrada' });
  const permisos = await permisosPractica(obtenerDb(), req.usuarioId!);
  if (!permisos.gestor && !(await esMiembro(req.usuarioId!, id, 'administrador'))) {
    return res.status(403).json({ error: 'Solo el alumno de esta empresa o quien administra el sistema puede reiniciarla' });
  }
  try {
    await obtenerDb().transaction((tx) => reiniciarEmpresaPractica(tx, id, req.usuarioId!));
  } catch (e) {
    if (e instanceof ErrorNegocio) return res.status(e.estado).json({ error: e.message });
    throw e;
  }
  res.json({ reiniciada: true });
});

/** Borra una empresa de práctica con todo lo registrado (por ejemplo, al terminar el curso). */
rutasPractica.delete('/empresas/:id', async (req, res) => {
  if (!(await exigir(req, res, 'gestor'))) return;
  const id = idDeRuta(req.params.id);
  if (!id || !(await empresaPractica(id))) return res.status(404).json({ error: 'Empresa de práctica no encontrada' });
  await obtenerDb().transaction(async (tx) => {
    await tx.update(documentosVenta).set({ referenciaId: null }).where(eq(documentosVenta.empresaId, id));
    await tx.update(documentosCompra).set({ referenciaId: null }).where(eq(documentosCompra.empresaId, id));
    await tx.delete(empresas).where(eq(empresas.id, id));
    await registrarAuditoria({ usuarioId: req.usuarioId, accion: 'borrar_empresa_practica', entidad: 'empresa', entidadId: id }, tx);
  });
  res.status(204).end();
});

/**
 * Crea alumnos con su empresa de práctica. Si el email ya existe, se le crea la empresa
 * (si aún no tiene una). La contraseña temporal se muestra una sola vez.
 */
rutasPractica.post('/alumnos', async (req, res) => {
  if (!(await exigir(req, res, 'gestor'))) return;
  const datos = validar(nuevosAlumnosSchema, req.body, res);
  if (!datos) return;
  const resultados: { nombre: string; email: string; passwordTemporal: string | null; empresaId: number | null; aviso: string | null }[] = [];
  const vistos = new Set<string>();
  for (const alumno of datos.alumnos) {
    if (vistos.has(alumno.email)) continue;
    vistos.add(alumno.email);
    const r = await obtenerDb().transaction(async (tx) => {
      const [existente] = await tx.select().from(usuarios).where(eq(usuarios.email, alumno.email));
      let id = existente?.id;
      let clave: string | null = null;
      if (existente) {
        const [yaTiene] = await tx
          .select({ id: empresas.id })
          .from(empresas)
          .where(and(eq(empresas.esPractica, true), eq(empresas.practicaDe, existente.id)));
        if (yaTiene) return { nombre: existente.nombre, email: alumno.email, passwordTemporal: null, empresaId: yaTiene.id, aviso: 'Ya tenía su empresa de práctica' };
      } else {
        clave = passwordTemporal();
        const [nuevo] = await tx
          .insert(usuarios)
          .values({ nombre: alumno.nombre, email: alumno.email, passwordHash: await bcrypt.hash(clave, 12), debeCambiarPassword: true })
          .returning({ id: usuarios.id });
        id = nuevo!.id;
      }
      const empresaId = await crearEmpresaPractica(tx, id!, req.usuarioId!);
      return { nombre: existente?.nombre ?? alumno.nombre, email: alumno.email, passwordTemporal: clave, empresaId, aviso: existente ? 'Ya tenía usuario: entra con su contraseña de siempre' : null };
    });
    resultados.push(r);
  }
  res.status(201).json(resultados);
});

rutasPractica.get('/profesores', async (req, res) => {
  if (!(await exigir(req, res, 'gestor'))) return;
  res.json(
    await obtenerDb()
      .select({ id: usuarios.id, nombre: usuarios.nombre, email: usuarios.email })
      .from(usuarios)
      .where(eq(usuarios.esProfesor, true))
      .orderBy(usuarios.nombre),
  );
});

/** Da el permiso de profesor. Si el email no existe, crea el usuario con contraseña temporal. */
rutasPractica.post('/profesores', async (req, res) => {
  if (!(await exigir(req, res, 'gestor'))) return;
  const datos = validar(nuevoProfesorSchema, req.body, res);
  if (!datos) return;
  const db = obtenerDb();
  const [existente] = await db.select().from(usuarios).where(eq(usuarios.email, datos.email));
  let clave: string | null = null;
  let id: number;
  if (existente) {
    await db.update(usuarios).set({ esProfesor: true }).where(eq(usuarios.id, existente.id));
    id = existente.id;
  } else {
    clave = passwordTemporal();
    const [nuevo] = await db
      .insert(usuarios)
      .values({ nombre: datos.nombre, email: datos.email, passwordHash: await bcrypt.hash(clave, 12), debeCambiarPassword: true, esProfesor: true })
      .returning({ id: usuarios.id });
    id = nuevo!.id;
  }
  await registrarAuditoria({ usuarioId: req.usuarioId, accion: 'dar_rol_profesor', entidad: 'usuario', entidadId: id });
  res.status(201).json({ id, nombre: existente?.nombre ?? datos.nombre, email: datos.email, passwordTemporal: clave });
});

rutasPractica.delete('/profesores/:id', async (req, res) => {
  if (!(await exigir(req, res, 'gestor'))) return;
  const id = idDeRuta(req.params.id);
  if (!id) return res.status(404).json({ error: 'Profesor no encontrado' });
  await obtenerDb().update(usuarios).set({ esProfesor: false }).where(eq(usuarios.id, id));
  await registrarAuditoria({ usuarioId: req.usuarioId, accion: 'quitar_rol_profesor', entidad: 'usuario', entidadId: id });
  res.status(204).end();
});
