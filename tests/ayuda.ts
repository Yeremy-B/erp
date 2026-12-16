/** Ayudas para las pruebas de la API. Borran toda la base indicada en TEST_DATABASE_URL. */
import request from 'supertest';
import type { Express } from 'express';

export async function prepararApp(url: string): Promise<{ app: Express; cerrarDb: () => Promise<void> }> {
  process.env.DATABASE_URL = url;
  process.env.JWT_SECRET = 'secreto-solo-para-pruebas-0123456789';
  const { env } = await import('../server/env.ts');
  env.DATABASE_URL = url;
  env.JWT_SECRET = process.env.JWT_SECRET;
  const dbModulo = await import('../server/db/index.ts');
  const { sql } = await import('drizzle-orm');
  const db = dbModulo.obtenerDb();
  await db.execute(sql`drop schema if exists public cascade`);
  await db.execute(sql`drop schema if exists drizzle cascade`);
  await db.execute(sql`create schema public`);
  const { aplicarMigraciones } = await import('../server/db/migrate.ts');
  await aplicarMigraciones();
  const { crearApp } = await import('../server/app.ts');
  return { app: crearApp({ intentosLogin: 1000 }), cerrarDb: dbModulo.cerrarDb };
}

/** Crea una empresa con un usuario del rol indicado, directo en la base, y devuelve su sesión. */
export async function entrarComo(
  app: Express,
  datos: { rut: string; email: string; rol: 'administrador' | 'ventas' | 'contabilidad' | 'rrhh'; empresaId?: number },
) {
  const { obtenerDb } = await import('../server/db/index.ts');
  const { empresas, usuarios, usuarioEmpresa } = await import('../server/db/schema.ts');
  const bcrypt = (await import('bcryptjs')).default;
  const db = obtenerDb();
  let empresaId = datos.empresaId;
  if (!empresaId) {
    const [emp] = await db
      .insert(empresas)
      .values({ rut: datos.rut, razonSocial: `Empresa ${datos.rut}`, giro: 'x', direccion: 'x', comuna: 'x', ciudad: 'x' })
      .returning();
    empresaId = emp!.id;
  }
  const [usr] = await db
    .insert(usuarios)
    .values({ nombre: datos.email, email: datos.email, passwordHash: await bcrypt.hash('clave-prueba-123', 4) })
    .returning();
  await db.insert(usuarioEmpresa).values({ usuarioId: usr!.id, empresaId, rol: datos.rol });
  const agente = request.agent(app);
  const res = await agente.post('/api/auth/login').send({ email: datos.email, password: 'clave-prueba-123' });
  if (res.status !== 200) throw new Error(`No se pudo entrar: ${res.status}`);
  return { agente, empresaId };
}

/** Lee una respuesta binaria (descargas). */
export function comoBuffer(r: import('supertest').Response, cb: (err: Error | null, body: Buffer) => void) {
  const partes: Buffer[] = [];
  const flujo = r as unknown as NodeJS.ReadableStream;
  flujo.on('data', (c: Buffer) => partes.push(c));
  flujo.on('end', () => cb(null, Buffer.concat(partes)));
}
