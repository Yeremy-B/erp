import type { NextFunction, Request, Response } from 'express';
import { and, eq } from 'drizzle-orm';
import { obtenerDb } from '../db/index.ts';
import { usuarioEmpresa, usuarios } from '../db/schema.ts';
import { COOKIE_SESION, leerToken } from '../services/sesion.ts';
import type { Rol } from '../../shared/roles.ts';
import { esEmpresaPractica, puedeRevisar } from '../services/practica.ts';
import { contextoPeticion } from '../services/contexto.ts';

declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace Express {
    interface Request {
      usuarioId?: number;
      /** Empresa activa, ya verificada contra la base de datos. */
      empresaId?: number;
      rol?: Rol;
      /** Profesor revisando la empresa de práctica de un alumno: solo puede mirar. */
      soloLectura?: boolean;
      tokenEmpresa?: number | null;
    }
  }
}

/** Exige una sesión válida de un usuario que existe. */
export async function requireAuth(req: Request, res: Response, next: NextFunction) {
  const token = req.cookies?.[COOKIE_SESION];
  const datos = typeof token === 'string' ? leerToken(token) : null;
  if (!datos) return res.status(401).json({ error: 'Debes iniciar sesión' });

  const [usuario] = await obtenerDb()
    .select({ id: usuarios.id })
    .from(usuarios)
    .where(eq(usuarios.id, datos.sub));
  if (!usuario) return res.status(401).json({ error: 'Debes iniciar sesión' });

  req.usuarioId = usuario.id;
  req.tokenEmpresa = datos.emp;
  next();
}

/**
 * Multiempresa: toma la empresa activa de la sesión y comprueba en la base de datos,
 * en cada petición, que el usuario sigue activo en ella. Todo lo que viene después
 * debe filtrar por req.empresaId y nunca por un id que mande el navegador.
 */
export async function requireEmpresa(req: Request, res: Response, next: NextFunction) {
  if (!req.usuarioId) return res.status(401).json({ error: 'Debes iniciar sesión' });
  if (!req.tokenEmpresa) return res.status(409).json({ error: 'Elige una empresa' });

  const [vinculo] = await obtenerDb()
    .select({ rol: usuarioEmpresa.rol })
    .from(usuarioEmpresa)
    .where(
      and(
        eq(usuarioEmpresa.usuarioId, req.usuarioId),
        eq(usuarioEmpresa.empresaId, req.tokenEmpresa),
        eq(usuarioEmpresa.activo, true),
      ),
    );
  if (!vinculo) {
    // El profesor (o quien administra el modo práctica) entra a mirar la empresa de un alumno
    // con los permisos de administrador, pero solo para leer: nada que cambie datos.
    if (await puedeRevisar(obtenerDb(), req.usuarioId, req.tokenEmpresa)) {
      if (req.method !== 'GET' && req.method !== 'HEAD') {
        return res.status(403).json({ error: 'Estás revisando la empresa de un alumno: solo puedes mirar, no cambiar datos.' });
      }
      req.empresaId = req.tokenEmpresa;
      req.rol = 'administrador';
      req.soloLectura = true;
      return contextoPeticion.run({ practica: true }, () => next());
    }
    return res.status(403).json({ error: 'No tienes acceso a esta empresa' });
  }

  req.empresaId = req.tokenEmpresa;
  req.rol = vinculo.rol;
  // Los PDF que se armen en esta petición necesitan saber si la empresa es de práctica.
  const practica = await esEmpresaPractica(obtenerDb(), req.tokenEmpresa);
  contextoPeticion.run({ practica }, () => next());
}

/** Deja pasar solo a los roles indicados en la empresa activa. */
export function requireRol(...roles: Rol[]) {
  return (req: Request, res: Response, next: NextFunction) => {
    if (!req.rol || !roles.includes(req.rol)) {
      return res.status(403).json({ error: 'Tu rol no tiene permiso para esta acción' });
    }
    next();
  };
}
