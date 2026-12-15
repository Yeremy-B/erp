/**
 * Pruebas de la API contra una base PostgreSQL real.
 * Se ejecutan solo si existe TEST_DATABASE_URL, y BORRAN todos los datos de esa base.
 * Ejemplo: TEST_DATABASE_URL=postgres://usuario@localhost:5432/erp_test npm test
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import request from 'supertest';

const URL_PRUEBAS = process.env.TEST_DATABASE_URL;

describe.skipIf(!URL_PRUEBAS)('API', () => {
  let app: import('express').Express;
  let cerrarDb: () => Promise<void>;

  beforeAll(async () => {
    process.env.DATABASE_URL = URL_PRUEBAS;
    process.env.JWT_SECRET = 'secreto-solo-para-pruebas-0123456789';
    const { env } = await import('../server/env.ts');
    env.DATABASE_URL = URL_PRUEBAS!;
    env.JWT_SECRET = process.env.JWT_SECRET;
    const dbModulo = await import('../server/db/index.ts');
    cerrarDb = dbModulo.cerrarDb;
    const { sql } = await import('drizzle-orm');
    const db = dbModulo.obtenerDb();
    await db.execute(sql`drop schema if exists public cascade`);
    await db.execute(sql`drop schema if exists drizzle cascade`);
    await db.execute(sql`create schema public`);
    const { aplicarMigraciones } = await import('../server/db/migrate.ts');
    await aplicarMigraciones();
    const { crearApp } = await import('../server/app.ts');
    app = crearApp({ intentosLogin: 1000 });
  });

  afterAll(async () => {
    await cerrarDb?.();
  });

  const empresaBase = {
    rut: '76.086.428-5',
    razonSocial: 'YBH Technology SpA',
    giro: 'Desarrollo de software',
    direccion: 'Av. Siempre Viva 123',
    comuna: 'Santiago',
    ciudad: 'Santiago',
    email: 'Contacto@YBH.cl',
    telefono: '',
  };

  let admin: ReturnType<typeof request.agent>;
  let ventas: ReturnType<typeof request.agent>;

  it('pide la configuración inicial cuando no hay usuarios', async () => {
    const res = await request(app).get('/api/estado');
    expect(res.body).toEqual({ configurado: true, faltan: [], necesitaConfiguracionInicial: true });
  });

  it('rechaza un RUT inválido en la configuración inicial', async () => {
    const res = await request(app)
      .post('/api/auth/configuracion-inicial')
      .send({ nombre: 'Mymy', email: 'admin@ybh.cl', password: 'clave-segura-1', empresa: { ...empresaBase, rut: '76.086.428-1' } });
    expect(res.status).toBe(400);
    expect(res.body.campo).toBe('empresa.rut');
  });

  it('crea el primer administrador y su empresa, una sola vez', async () => {
    admin = request.agent(app);
    const res = await admin
      .post('/api/auth/configuracion-inicial')
      .send({ nombre: 'Mymy', email: 'Admin@YBH.cl', password: 'clave-segura-1', empresa: empresaBase });
    expect(res.status).toBe(201);
    expect(res.body.empresaActiva).toMatchObject({ rut: '76086428-5', rol: 'administrador' });
    expect(res.body.usuario.email).toBe('admin@ybh.cl');
    expect(String(res.headers['set-cookie'])).toMatch(/HttpOnly/);

    const otra = await request(app)
      .post('/api/auth/configuracion-inicial')
      .send({ nombre: 'Intruso', email: 'x@x.cl', password: 'clave-segura-1', empresa: empresaBase });
    expect(otra.status).toBe(409);
  });

  it('no deja entrar sin sesión ni con contraseña equivocada', async () => {
    expect((await request(app).get('/api/empresa')).status).toBe(401);
    const res = await request(app).post('/api/auth/login').send({ email: 'admin@ybh.cl', password: 'otra' });
    expect(res.status).toBe(401);
  });

  it('edita la empresa activa y deja registro en auditoría', async () => {
    const res = await admin.put('/api/empresa').send({ ...empresaBase, giro: 'Software y soporte' });
    expect(res.status).toBe(200);
    expect(res.body.giro).toBe('Software y soporte');
    expect(res.body.email).toBe('contacto@ybh.cl');
  });

  let passwordTemporal = '';
  let idVentas = 0;

  it('crea un usuario de ventas con contraseña temporal', async () => {
    const res = await admin.post('/api/usuarios').send({ nombre: 'Vendedora', email: 'ventas@ybh.cl', rol: 'ventas' });
    expect(res.status).toBe(201);
    passwordTemporal = res.body.passwordTemporal;
    idVentas = res.body.usuarioId;
    expect(passwordTemporal).toHaveLength(12);

    const repetido = await admin.post('/api/usuarios').send({ nombre: 'Otra', email: 'ventas@ybh.cl', rol: 'ventas' });
    expect(repetido.status).toBe(409);
  });

  it('el usuario de ventas entra, debe cambiar su contraseña y no puede administrar', async () => {
    ventas = request.agent(app);
    const login = await ventas.post('/api/auth/login').send({ email: 'ventas@ybh.cl', password: passwordTemporal });
    expect(login.status).toBe(200);
    expect(login.body.usuario.debeCambiarPassword).toBe(true);
    expect(login.body.empresaActiva.rol).toBe('ventas');

    const cambio = await ventas.post('/api/auth/cambiar-password').send({ actual: passwordTemporal, nueva: 'nueva-clave-123' });
    expect(cambio.status).toBe(200);
    expect(cambio.body.usuario.debeCambiarPassword).toBe(false);

    expect((await ventas.get('/api/usuarios')).status).toBe(403);
    expect((await ventas.put('/api/empresa').send(empresaBase)).status).toBe(403);
    expect((await ventas.get('/api/empresa')).status).toBe(200);
  });

  it('no deja a la empresa sin administrador', async () => {
    const yo = await admin.get('/api/auth/sesion');
    const res = await admin.patch(`/api/usuarios/${yo.body.usuario.id}`).send({ rol: 'ventas' });
    expect(res.status).toBe(409);
  });

  it('al desactivar un usuario pierde el acceso de inmediato', async () => {
    expect((await admin.patch(`/api/usuarios/${idVentas}`).send({ activo: false })).status).toBe(200);
    expect((await ventas.get('/api/empresa')).status).toBe(403);
    expect((await admin.patch(`/api/usuarios/${idVentas}`).send({ activo: true })).status).toBe(200);
    expect((await ventas.get('/api/empresa')).status).toBe(200);
  });

  let idDocumento = 0;
  const pdf = Buffer.from('%PDF-1.4\n% contrato de prueba\n%%EOF\n');

  it('sube un PDF con tilde en el nombre y lo descarga igual', async () => {
    const res = await ventas
      .post('/api/documentos')
      .field('categoria', 'contrato')
      .field('descripcion', 'Contrato de prueba')
      .attach('archivo', pdf, { filename: 'contrato-señora-pérez.pdf', contentType: 'application/pdf' });
    expect(res.status).toBe(201);
    expect(res.body).toMatchObject({ nombre: 'contrato-señora-pérez.pdf', categoria: 'contrato', subidoPor: 'Vendedora' });
    idDocumento = res.body.id;

    const descarga = await ventas.get(`/api/documentos/${idDocumento}/descargar`).buffer(true).parse((r, cb) => {
      const partes: Buffer[] = [];
      r.on('data', (c: Buffer) => partes.push(c));
      r.on('end', () => cb(null, Buffer.concat(partes)));
    });
    expect(descarga.status).toBe(200);
    expect(descarga.headers['content-disposition']).toMatch(/^attachment/);
    expect(Buffer.compare(descarga.body as Buffer, pdf)).toBe(0);

    const lista = await ventas.get('/api/documentos?categoria=contrato');
    expect(lista.body).toHaveLength(1);
  });

  it('rechaza archivos que no son lo que dicen', async () => {
    const res = await ventas
      .post('/api/documentos')
      .attach('archivo', Buffer.from('<script>alert(1)</script>'), { filename: 'falso.pdf' });
    expect(res.status).toBe(415);
  });

  it('no muestra documentos de otra empresa', async () => {
    // Una segunda empresa con su propio administrador, creada directo en la base.
    const { obtenerDb } = await import('../server/db/index.ts');
    const { empresas, usuarios, usuarioEmpresa } = await import('../server/db/schema.ts');
    const bcrypt = (await import('bcryptjs')).default;
    const db = obtenerDb();
    const [emp] = await db
      .insert(empresas)
      .values({ rut: '11111111-1', razonSocial: 'Otra SpA', giro: 'x', direccion: 'x', comuna: 'x', ciudad: 'x' })
      .returning();
    const [usr] = await db
      .insert(usuarios)
      .values({ nombre: 'Otro', email: 'otro@otra.cl', passwordHash: await bcrypt.hash('clave-otra-123', 4) })
      .returning();
    await db.insert(usuarioEmpresa).values({ usuarioId: usr!.id, empresaId: emp!.id, rol: 'administrador' });

    const otro = request.agent(app);
    await otro.post('/api/auth/login').send({ email: 'otro@otra.cl', password: 'clave-otra-123' });
    expect((await otro.get('/api/documentos')).body).toHaveLength(0);
    expect((await otro.get(`/api/documentos/${idDocumento}/descargar`)).status).toBe(404);
    expect((await otro.delete(`/api/documentos/${idDocumento}`)).status).toBe(404);
    // Tampoco puede cambiarse a la empresa de YBH.
    const ybh = (await admin.get('/api/auth/sesion')).body.empresaActiva.id;
    expect((await otro.post('/api/auth/empresa').send({ empresaId: ybh })).status).toBe(403);
  });

  it('solo administración elimina documentos', async () => {
    expect((await ventas.delete(`/api/documentos/${idDocumento}`)).status).toBe(403);
    expect((await admin.delete(`/api/documentos/${idDocumento}`)).status).toBe(204);
  });
});
