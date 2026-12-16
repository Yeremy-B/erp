import jwt from 'jsonwebtoken';
import type { Response } from 'express';
import { and, asc, eq, sql } from 'drizzle-orm';
import { env } from '../env.ts';
import { obtenerDb } from '../db/index.ts';
import { empresas, trabajadores, usuarioEmpresa, usuarios } from '../db/schema.ts';
import type { EmpresaDeUsuario, Sesion } from '../../shared/tipos.ts';
import { permisosPractica } from './practica.ts';

export const COOKIE_SESION = 'erp_sesion';
const DURACION_HORAS = 8;

export interface DatosToken {
  /** id del usuario */
  sub: number;
  /** empresa activa, o null si aún no elige */
  emp: number | null;
}

export function firmarToken(datos: DatosToken): string {
  return jwt.sign({ emp: datos.emp }, env.JWT_SECRET, {
    subject: String(datos.sub),
    expiresIn: `${DURACION_HORAS}h`,
  });
}

export function leerToken(token: string): DatosToken | null {
  try {
    const pago = jwt.verify(token, env.JWT_SECRET) as jwt.JwtPayload & { emp?: number | null };
    const sub = Number(pago.sub);
    if (!Number.isInteger(sub)) return null;
    return { sub, emp: typeof pago.emp === 'number' ? pago.emp : null };
  } catch {
    return null;
  }
}

/** Deja la sesión en una cookie httpOnly: el JavaScript del navegador no puede leerla. */
export function guardarCookie(res: Response, datos: DatosToken): void {
  res.cookie(COOKIE_SESION, firmarToken(datos), {
    httpOnly: true,
    sameSite: 'lax',
    secure: env.produccion,
    maxAge: DURACION_HORAS * 60 * 60 * 1000,
    path: '/',
  });
}

export function borrarCookie(res: Response): void {
  res.clearCookie(COOKIE_SESION, { path: '/' });
}

/**
 * Empresas en que el usuario está activo, con su rol. A quien revisa el modo práctica
 * (profesor o administrador del sistema) se le suman las empresas de práctica de los
 * alumnos, para entrar a mirarlas sin poder cambiarlas.
 */
export async function empresasDelUsuario(usuarioId: number): Promise<EmpresaDeUsuario[]> {
  const db = obtenerDb();
  const filas = await db
    .select({
      id: empresas.id,
      rut: empresas.rut,
      razonSocial: empresas.razonSocial,
      rol: usuarioEmpresa.rol,
      esTrabajador: sql<boolean>`${trabajadores.id} is not null`,
      esPractica: empresas.esPractica,
      alumno: usuarios.nombre,
    })
    .from(usuarioEmpresa)
    .innerJoin(empresas, eq(empresas.id, usuarioEmpresa.empresaId))
    .leftJoin(usuarios, eq(usuarios.id, empresas.practicaDe))
    .leftJoin(trabajadores, and(eq(trabajadores.empresaId, usuarioEmpresa.empresaId), eq(trabajadores.usuarioId, usuarioEmpresa.usuarioId)))
    .where(and(eq(usuarioEmpresa.usuarioId, usuarioId), eq(usuarioEmpresa.activo, true)))
    .orderBy(empresas.razonSocial);
  const lista: EmpresaDeUsuario[] = filas;

  if ((await permisosPractica(db, usuarioId)).revisa) {
    const propias = new Set(filas.map((f) => f.id));
    const practica = await db
      .select({ id: empresas.id, rut: empresas.rut, razonSocial: empresas.razonSocial, alumno: usuarios.nombre })
      .from(empresas)
      .leftJoin(usuarios, eq(usuarios.id, empresas.practicaDe))
      .where(eq(empresas.esPractica, true))
      .orderBy(asc(usuarios.nombre), asc(empresas.id));
    for (const e of practica) {
      if (propias.has(e.id)) continue;
      lista.push({ ...e, rol: 'administrador', esTrabajador: false, esPractica: true, soloLectura: true });
    }
  }
  return lista;
}

/** Arma la sesión que ve el frontend. */
export async function armarSesion(usuarioId: number, empresaActivaId: number | null): Promise<Sesion | null> {
  const [usuario] = await obtenerDb()
    .select({
      id: usuarios.id,
      nombre: usuarios.nombre,
      email: usuarios.email,
      debeCambiarPassword: usuarios.debeCambiarPassword,
    })
    .from(usuarios)
    .where(eq(usuarios.id, usuarioId));
  if (!usuario) return null;
  const lista = await empresasDelUsuario(usuarioId);
  const empresaActiva = lista.find((e) => e.id === empresaActivaId) ?? null;
  return { usuario, empresas: lista, empresaActiva, practica: await permisosPractica(obtenerDb(), usuarioId) };
}
