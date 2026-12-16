import { Router } from 'express';
import crypto from 'node:crypto';
import bcrypt from 'bcryptjs';
import { and, eq, ne, sql } from 'drizzle-orm';
import { obtenerDb } from '../db/index.ts';
import { usuarioEmpresa, usuarios } from '../db/schema.ts';
import { requireRol } from '../middleware/auth.ts';
import { registrarAuditoria } from '../services/auditoria.ts';
import { idDeRuta, validar } from '../validar.ts';
import { cambioUsuarioSchema, nuevoUsuarioSchema } from '../../shared/validacion.ts';
import type { UsuarioDeEmpresa } from '../../shared/tipos.ts';

/** Usuarios de la empresa activa. Solo para administradores. */
export const rutasUsuarios = Router();
rutasUsuarios.use(requireRol('administrador'));

function generarPasswordTemporal(): string {
  return crypto.randomBytes(9).toString('base64url');
}

rutasUsuarios.get('/', async (req, res) => {
  const lista: UsuarioDeEmpresa[] = await obtenerDb()
    .select({
      id: usuarios.id,
      nombre: usuarios.nombre,
      email: usuarios.email,
      rol: usuarioEmpresa.rol,
      activo: usuarioEmpresa.activo,
    })
    .from(usuarioEmpresa)
    .innerJoin(usuarios, eq(usuarios.id, usuarioEmpresa.usuarioId))
    .where(eq(usuarioEmpresa.empresaId, req.empresaId!))
    .orderBy(usuarios.nombre);
  res.json(lista);
});

/**
 * Agrega un usuario a la empresa. Si el email ya existe (por ejemplo, alguien de otra empresa),
 * solo se le da acceso; si no, se crea con una contraseña temporal que se muestra una sola vez.
 */
rutasUsuarios.post('/', async (req, res) => {
  const datos = validar(nuevoUsuarioSchema, req.body, res);
  if (!datos) return;
  const db = obtenerDb();

  const resultado = await db.transaction(async (tx) => {
    const [existente] = await tx.select({ id: usuarios.id }).from(usuarios).where(eq(usuarios.email, datos.email));
    let usuarioId: number;
    let passwordTemporal: string | null = null;

    if (existente) {
      const [vinculo] = await tx
        .select()
        .from(usuarioEmpresa)
        .where(and(eq(usuarioEmpresa.usuarioId, existente.id), eq(usuarioEmpresa.empresaId, req.empresaId!)));
      if (vinculo) return { error: 'Ese usuario ya está en esta empresa' } as const;
      usuarioId = existente.id;
    } else {
      passwordTemporal = generarPasswordTemporal();
      const [nuevo] = await tx
        .insert(usuarios)
        .values({
          nombre: datos.nombre,
          email: datos.email,
          passwordHash: await bcrypt.hash(passwordTemporal, 12),
          debeCambiarPassword: true,
        })
        .returning({ id: usuarios.id });
      if (!nuevo) throw new Error('No se pudo crear el usuario');
      usuarioId = nuevo.id;
    }

    await tx.insert(usuarioEmpresa).values({ usuarioId, empresaId: req.empresaId!, rol: datos.rol });
    await registrarAuditoria(
      {
        empresaId: req.empresaId,
        usuarioId: req.usuarioId,
        accion: existente ? 'agregar_usuario_existente' : 'crear_usuario',
        entidad: 'usuario',
        entidadId: usuarioId,
        detalle: { email: datos.email, rol: datos.rol },
      },
      tx,
    );
    return { usuarioId, passwordTemporal } as const;
  });

  if ('error' in resultado) return res.status(409).json({ error: resultado.error, campo: 'email' });
  res.status(201).json(resultado);
});

/** Cambia el rol o activa/desactiva el acceso a esta empresa. Siempre queda al menos un administrador activo. */
rutasUsuarios.patch('/:id', async (req, res) => {
  const usuarioId = idDeRuta(req.params.id);
  if (!usuarioId) return res.status(400).json({ error: 'Usuario no válido' });
  const datos = validar(cambioUsuarioSchema, req.body, res);
  if (!datos) return;
  const db = obtenerDb();

  const resultado = await db.transaction(async (tx) => {
    // Bloquea los vínculos de la empresa para contar administradores sin carreras.
    await tx.execute(
      sql`select 1 from ${usuarioEmpresa} where ${usuarioEmpresa.empresaId} = ${req.empresaId!} for update`,
    );
    const [vinculo] = await tx
      .select()
      .from(usuarioEmpresa)
      .where(and(eq(usuarioEmpresa.usuarioId, usuarioId), eq(usuarioEmpresa.empresaId, req.empresaId!)));
    if (!vinculo) return { estado: 404, error: 'Usuario no encontrado en esta empresa' } as const;

    if (vinculo.rol === 'trabajador' && datos.rol) {
      return { estado: 409, error: 'El acceso al portal del trabajador se da y se quita desde su ficha en Recursos humanos' } as const;
    }
    const nuevoRol = datos.rol ?? vinculo.rol;
    const nuevoActivo = datos.activo ?? vinculo.activo;
    const dejaDeSerAdmin = vinculo.rol === 'administrador' && vinculo.activo && (nuevoRol !== 'administrador' || !nuevoActivo);
    if (dejaDeSerAdmin) {
      const [otros] = await tx
        .select({ total: sql<number>`count(*)::int` })
        .from(usuarioEmpresa)
        .where(
          and(
            eq(usuarioEmpresa.empresaId, req.empresaId!),
            eq(usuarioEmpresa.rol, 'administrador'),
            eq(usuarioEmpresa.activo, true),
            ne(usuarioEmpresa.usuarioId, usuarioId),
          ),
        );
      if ((otros?.total ?? 0) === 0) {
        return { estado: 409, error: 'La empresa debe tener al menos un administrador activo' } as const;
      }
    }

    await tx
      .update(usuarioEmpresa)
      .set({ rol: nuevoRol, activo: nuevoActivo })
      .where(and(eq(usuarioEmpresa.usuarioId, usuarioId), eq(usuarioEmpresa.empresaId, req.empresaId!)));
    await registrarAuditoria(
      {
        empresaId: req.empresaId,
        usuarioId: req.usuarioId,
        accion: 'cambiar_acceso',
        entidad: 'usuario',
        entidadId: usuarioId,
        detalle: { antes: { rol: vinculo.rol, activo: vinculo.activo }, despues: { rol: nuevoRol, activo: nuevoActivo } },
      },
      tx,
    );
    return { estado: 200 } as const;
  });

  if (resultado.estado !== 200) return res.status(resultado.estado).json({ error: resultado.error });
  res.json({ ok: true });
});
