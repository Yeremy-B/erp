/**
 * Pruebas del modo práctica: alta de alumnos con su empresa de ejemplo, el caso de noviembre
 * registrado completo por la API (las cifras deben coincidir con la solución del profesor),
 * el profesor que revisa sin poder cambiar nada y el botón reiniciar.
 * Se ejecutan solo si existe TEST_DATABASE_URL, y BORRAN todos los datos de esa base.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import request from 'supertest';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { comoBuffer, prepararApp } from './ayuda.ts';
import caso from './practica-caso.json' with { type: 'json' };
import { APERTURA_PRACTICA, CASO_NOVIEMBRE, ESPERADO_NOVIEMBRE, PRODUCTOS_PRACTICA, TERCEROS_PRACTICA } from '../shared/practica.ts';
import { normalizarRut } from '../shared/rut.ts';

const URL_PRUEBAS = process.env.TEST_DATABASE_URL;

/** Texto del PDF, leído con pdftotext (poppler). */
function textoPdf(pdf: Buffer): string {
  const dir = mkdtempSync(path.join(tmpdir(), 'erp-pdf-'));
  const archivo = path.join(dir, 'doc.pdf');
  writeFileSync(archivo, pdf);
  try {
    return execFileSync('pdftotext', [archivo, '-'], { encoding: 'utf8' });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}
const hayPdftotext = (() => {
  try {
    execFileSync('pdftotext', ['-v'], { stdio: 'ignore' });
    return true;
  } catch {
    return false;
  }
})();
function pdfDice(pdf: Buffer, texto: string): boolean {
  return textoPdf(pdf).includes(texto);
}

describe('datos de práctica', () => {
  it('el asiento de apertura cuadra y el caso trae un paso por movimiento', () => {
    const debe = APERTURA_PRACTICA.reduce((s, l) => s + l.debe, 0);
    const haber = APERTURA_PRACTICA.reduce((s, l) => s + l.haber, 0);
    expect(debe).toBe(haber);
    const inventario = PRODUCTOS_PRACTICA.reduce((s, p) => s + (p.stockInicial ?? 0) * (p.costoInicial ?? 0), 0);
    expect(APERTURA_PRACTICA.find((l) => l.codigo === '1.1.05')?.debe).toBe(inventario);
    expect(CASO_NOVIEMBRE).toHaveLength(caso.movimientos.length);
    expect(ESPERADO_NOVIEMBRE.ivaDebito - ESPERADO_NOVIEMBRE.ivaCredito).toBe(27_276);
  });
});

describe.skipIf(!URL_PRUEBAS)('Modo práctica en la API', () => {
  let app: import('express').Express;
  let cerrarDb: () => Promise<void>;
  type Agente = ReturnType<typeof request.agent>;
  let gestor: Agente;
  let alumna: Agente;
  let alumno2: Agente;
  let profe: Agente;
  let empresaAlumna: number;
  let empresaAlumno2: number;

  const entrar = async (email: string, password: string) => {
    const agente = request.agent(app);
    const r = await agente.post('/api/auth/login').send({ email, password });
    expect(r.status).toBe(200);
    return agente;
  };

  beforeAll(async () => {
    ({ app, cerrarDb } = await prepararApp(URL_PRUEBAS!));
    gestor = request.agent(app);
    const r = await gestor.post('/api/auth/configuracion-inicial').send({
      nombre: 'Administradora',
      email: 'admin@liceo.example',
      password: 'clave-segura-123',
      empresa: { rut: '76.086.428-5', razonSocial: 'Liceo Técnico', giro: 'Educación', direccion: 'x', comuna: 'Temuco', ciudad: 'Temuco' },
    });
    expect(r.status).toBe(201);
  });

  afterAll(async () => {
    await cerrarDb?.();
  });

  it('la administradora crea alumnos y cada uno recibe su empresa con datos de ejemplo', async () => {
    const sesion = await gestor.get('/api/auth/sesion');
    expect(sesion.body.practica).toEqual({ gestor: true, profesor: false, revisa: true });

    const r = await gestor.post('/api/practica/alumnos').send({
      alumnos: [
        { nombre: 'Ana Pérez', email: 'ana@alumnos.example' },
        { nombre: 'Benito Soto', email: 'benito@alumnos.example' },
        { nombre: 'Ana repetida', email: 'ana@alumnos.example' },
      ],
    });
    expect(r.status).toBe(201);
    expect(r.body).toHaveLength(2);
    const [ana, benito] = r.body as { email: string; passwordTemporal: string; empresaId: number }[];
    empresaAlumna = ana!.empresaId;
    empresaAlumno2 = benito!.empresaId;
    expect(ana!.passwordTemporal).toBeTruthy();

    // Volver a darla de alta no crea otra empresa.
    const otra = await gestor.post('/api/practica/alumnos').send({ alumnos: [{ nombre: 'Ana', email: 'ana@alumnos.example' }] });
    expect(otra.body[0]).toMatchObject({ empresaId: empresaAlumna, passwordTemporal: null });

    alumna = await entrar('ana@alumnos.example', ana!.passwordTemporal);
    alumno2 = await entrar('benito@alumnos.example', benito!.passwordTemporal);
    const s = await alumna.get('/api/auth/sesion');
    expect(s.body.empresaActiva).toMatchObject({ id: empresaAlumna, rol: 'administrador', esPractica: true, alumno: 'Ana Pérez' });
    expect(s.body.empresas).toHaveLength(1);
    expect(s.body.practica.revisa).toBe(false);

    expect((await alumna.get('/api/terceros')).body).toHaveLength(TERCEROS_PRACTICA.length);
    expect((await alumna.get('/api/productos')).body).toHaveLength(PRODUCTOS_PRACTICA.length);
    const balance = (await alumna.get('/api/contabilidad/balance?desde=2026-01-01&hasta=2026-12-31')).body;
    expect(balance.totales.debitos).toBe(balance.totales.creditos);
    expect(balance.totales.debitos).toBe(12_594_500);
  });

  it('el alumno no ve las empresas de los demás ni el panel del profesor', async () => {
    expect((await alumna.get('/api/practica/empresas')).status).toBe(403);
    expect((await alumna.post('/api/auth/empresa').send({ empresaId: empresaAlumno2 })).status).toBe(403);
    expect((await alumna.get(`/api/practica/empresas/${empresaAlumno2}/avance`)).status).toBe(403);
    expect((await alumna.post(`/api/practica/empresas/${empresaAlumno2}/reiniciar`)).status).toBe(403);
    expect((await alumna.post('/api/practica/alumnos').send({ alumnos: [{ nombre: 'x', email: 'x@x.example' }] })).status).toBe(403);
  });

  it('el caso de noviembre registrado completo da las cifras de la solución', async () => {
    const terceros = (await alumna.get('/api/terceros')).body as { id: number; rut: string }[];
    const productos = (await alumna.get('/api/productos')).body as { id: number; codigo: string }[];
    const cuentas = (await alumna.get('/api/cuentas')).body as { id: number; codigo: string }[];
    const idTercero = (rut: string) => terceros.find((t) => t.rut === normalizarRut(rut))!.id;
    const idProducto = (codigo: string) => productos.find((p) => p.codigo === codigo)!.id;
    const ids = new Map<number, number>();

    for (const m of caso.movimientos as (Record<string, unknown> & { n: number; tipo: string; fecha: string })[]) {
      const lineas = m.tipo === 'manual' ? undefined : (m.lineas as { codigo: string | null; descripcion: string; cantidad: number; precio: number }[] | undefined)?.map((l) => ({
        productoId: l.codigo ? idProducto(l.codigo) : null,
        descripcion: l.descripcion,
        cantidad: l.cantidad,
        unidad: 'UN',
        precioUnitario: l.precio,
        exento: m.tipo === 'compra_exenta',
      }));
      let r;
      if (m.tipo.startsWith('venta_')) {
        const tipo = { venta_factura: 'factura', venta_boleta: 'boleta', venta_nc: 'nota_credito' }[m.tipo];
        r = await alumna.post('/api/ventas').send({
          tipo,
          fecha: m.fecha,
          terceroId: m.rut ? idTercero(m.rut as string) : null,
          referenciaId: m.ref ? ids.get(m.ref as number) : null,
          motivo: m.motivo ?? null,
          lineas,
        });
        expect(r.body.folio).toBe(m.folio);
      } else if (m.tipo.startsWith('compra_')) {
        r = await alumna.post('/api/compras').send({
          tipo: m.tipo === 'compra_nc' ? 'nota_credito' : 'factura',
          folio: m.folio,
          fecha: m.fecha,
          fechaVencimiento: m.venc ?? null,
          terceroId: idTercero(m.rut as string),
          referenciaId: m.ref ? ids.get(m.ref as number) : null,
          motivo: m.motivo ?? null,
          lineas,
        });
      } else if (m.tipo === 'cobro') {
        r = await alumna.post(`/api/ventas/${ids.get(m.ref as number)}/cobros`).send({ fecha: m.fecha, monto: m.monto, medio: 'transferencia' });
      } else if (m.tipo === 'pago') {
        r = await alumna.post(`/api/compras/${ids.get(m.ref as number)}/pagos`).send({ fecha: m.fecha, monto: m.monto, medio: 'transferencia' });
      } else {
        r = await alumna.post('/api/contabilidad/asientos').send({
          fecha: m.fecha,
          glosa: m.glosa,
          lineas: (m.lineas as { codigo: string; debe: number; haber: number }[]).map((l) => ({
            cuentaId: cuentas.find((c) => c.codigo === l.codigo)!.id,
            debe: l.debe,
            haber: l.haber,
          })),
        });
      }
      expect(r.status, `movimiento ${m.n}: ${JSON.stringify(r.body)}`).toBeLessThan(300);
      if (r.body.id) ids.set(m.n, r.body.id);
    }

    const avance = (await gestor.get(`/api/practica/empresas/${empresaAlumna}/avance`)).body;
    expect(avance.puntos.filter((p: { ok: boolean }) => !p.ok)).toEqual([]);
    expect(avance.correctos).toBe(avance.total);

    // El alumno ve qué está bien, pero no las cifras esperadas.
    const propio = (await alumna.get(`/api/practica/empresas/${empresaAlumna}/avance`)).body;
    expect(propio.correctos).toBe(propio.total);
    expect(propio.puntos.every((p: { esperado: string }) => p.esperado === '')).toBe(true);

    // Centralizado el mes, los saldos coinciden con la solución del profesor.
    expect((await alumna.post('/api/contabilidad/centralizar').send({ periodo: '2026-11' })).status).toBe(200);
    const balance = (await alumna.get('/api/contabilidad/balance?desde=2026-01-01&hasta=2026-12-31')).body as {
      filas: { codigo: string; deudor: number; acreedor: number }[];
    };
    const saldo = (codigo: string) => {
      const f = balance.filas.find((x) => x.codigo === codigo)!;
      return f.deudor - f.acreedor;
    };
    expect(saldo('1.1.05')).toBe(caso.contable.mercaderias);
    expect(saldo('4.1.01')).toBe(caso.contable.costoVentas);
    expect(saldo('1.1.02')).toBe(caso.contable.banco);
    expect(saldo('1.1.01')).toBe(caso.contable.caja);

    // El otro alumno no ha hecho nada.
    const vacio = (await gestor.get(`/api/practica/empresas/${empresaAlumno2}/avance`)).body;
    expect(vacio.correctos).toBeLessThan(vacio.total);
  });

  it('el profesor entra a mirar cualquier empresa de práctica, sin poder cambiarla, y deja su revisión', async () => {
    const r = await gestor.post('/api/practica/profesores').send({ nombre: 'Profesor Rojas', email: 'profe@liceo.example' });
    expect(r.status).toBe(201);
    profe = await entrar('profe@liceo.example', r.body.passwordTemporal);

    const sesion = (await profe.get('/api/auth/sesion')).body;
    expect(sesion.practica).toEqual({ gestor: false, profesor: true, revisa: true });
    expect(sesion.empresas.map((e: { id: number }) => e.id).sort()).toEqual([empresaAlumna, empresaAlumno2].sort());
    expect(sesion.empresas.every((e: { soloLectura: boolean }) => e.soloLectura)).toBe(true);
    // Al entrar parte en el panel, no dentro de la empresa de un alumno.
    expect(sesion.empresaActiva).toBeNull();
    // La administradora, en cambio, entra directo a su empresa aunque vea las de práctica.
    const admin = await entrar('admin@liceo.example', 'clave-segura-123');
    const suya = (await admin.get('/api/auth/sesion')).body;
    expect(suya.empresaActiva).toMatchObject({ razonSocial: 'Liceo Técnico', esPractica: false });

    const lista = (await profe.get('/api/practica/empresas')).body;
    expect(lista.find((e: { id: number }) => e.id === empresaAlumna)).toMatchObject({ alumno: 'Ana Pérez', ventas: 8, compras: 6, asientos: 6 });

    expect((await profe.post('/api/auth/empresa').send({ empresaId: empresaAlumna })).status).toBe(200);
    expect((await profe.get('/api/ventas')).body).toHaveLength(8);
    expect((await profe.get('/api/contabilidad/asientos')).status).toBe(200);
    const intento = await profe.post('/api/contabilidad/asientos').send({ fecha: '2026-11-30', glosa: 'x', lineas: [] });
    expect(intento.status).toBe(403);
    expect((await profe.put('/api/empresa').send({})).status).toBe(403);
    expect((await profe.post(`/api/practica/empresas/${empresaAlumna}/reiniciar`)).status).toBe(403);
    expect((await profe.get('/api/practica/profesores')).status).toBe(403);

    // Una empresa que no es de práctica queda fuera de su alcance.
    const principal = (await gestor.get('/api/auth/sesion')).body.empresas.find((e: { esPractica: boolean }) => !e.esPractica).id;
    expect((await profe.post('/api/auth/empresa').send({ empresaId: principal })).status).toBe(403);

    const revision = await profe.post(`/api/practica/empresas/${empresaAlumna}/revisiones`).send({ nota: 6.5, comentario: 'Muy bien el IVA.' });
    expect(revision.status).toBe(201);
    expect((await profe.post(`/api/practica/empresas/${empresaAlumna}/revisiones`).send({ nota: 8, comentario: 'x' })).status).toBe(400);
    const vistas = (await alumna.get(`/api/practica/empresas/${empresaAlumna}/revisiones`)).body;
    expect(vistas[0]).toMatchObject({ nota: 6.5, comentario: 'Muy bien el IVA.', profesor: 'Profesor Rojas' });
    expect((await alumna.post(`/api/practica/empresas/${empresaAlumna}/revisiones`).send({ comentario: 'me pongo un 7' })).status).toBe(403);
  });

  it('el alumno reinicia su empresa y vuelve a los datos de ejemplo, sin perder la revisión', async () => {
    const r = await alumna.post(`/api/practica/empresas/${empresaAlumna}/reiniciar`);
    expect(r.status).toBe(200);
    const sesion = (await alumna.get('/api/auth/sesion')).body;
    expect(sesion.empresaActiva.id).toBe(empresaAlumna);
    expect((await alumna.get('/api/ventas')).body).toHaveLength(0);
    expect((await alumna.get('/api/compras')).body).toHaveLength(0);
    expect((await alumna.get('/api/terceros')).body).toHaveLength(TERCEROS_PRACTICA.length);
    const existencias = (await alumna.get('/api/inventario/existencias')).body as { cantidad: number }[];
    expect(existencias.reduce((s, e) => s + e.cantidad, 0)).toBe(PRODUCTOS_PRACTICA.reduce((s, p) => s + (p.stockInicial ?? 0), 0));
    expect((await alumna.get(`/api/practica/empresas/${empresaAlumna}/revisiones`)).body).toHaveLength(1);

    // Y puede volver a empezar el caso desde el folio 1.
    const terceros = (await alumna.get('/api/terceros')).body as { id: number }[];
    const venta = await alumna.post('/api/ventas').send({
      tipo: 'factura',
      fecha: '2026-11-03',
      terceroId: terceros[0]!.id,
      lineas: [{ descripcion: 'Prueba', cantidad: 1, unidad: 'UN', precioUnitario: 1000 }],
    });
    expect(venta.body.folio).toBe(1);

    // Los PDF de una empresa de práctica llevan la marca; los de la empresa real, no.
    if (!hayPdftotext) return;
    const pdf = await alumna.get(`/api/ventas/${venta.body.id}/pdf`).buffer(true).parse(comoBuffer);
    expect(pdfDice(pdf.body as Buffer, 'DOCUMENTO DE PRÁCTICA')).toBe(true);
    const boleta = await gestor.post('/api/ventas').send({
      tipo: 'boleta',
      fecha: '2026-11-03',
      lineas: [{ descripcion: 'Prueba', cantidad: 1, unidad: 'UN', precioUnitario: 1000 }],
    });
    expect(boleta.status).toBe(201);
    const real = await gestor.get(`/api/ventas/${boleta.body.id}/pdf`).buffer(true).parse(comoBuffer);
        expect(pdfDice(real.body as Buffer, 'BOLETA')).toBe(true);
    expect(pdfDice(real.body as Buffer, 'DOCUMENTO DE PRÁCTICA')).toBe(false);
  });

  it('en una empresa de práctica la facturación electrónica es solo simulada', async () => {
    const r = (await alumna.get('/api/dte/configuracion')).body;
    expect(r.disponibles).toEqual(['simulado']);
    const config = { giro: 'Librería', actecos: [523930], resolucionNumero: 0, resolucionFecha: '2026-11-01' };
    expect((await alumna.put('/api/dte/configuracion').send({ ...config, proveedor: 'libredte' })).status).toBe(409);
    expect((await alumna.put('/api/dte/configuracion').send({ ...config, proveedor: 'simulado' })).status).toBe(200);
  });

  it('la administradora borra una empresa de práctica', async () => {
    expect((await profe.delete(`/api/practica/empresas/${empresaAlumno2}`)).status).toBe(403);
    expect((await gestor.delete(`/api/practica/empresas/${empresaAlumno2}`)).status).toBe(204);
    expect((await gestor.get('/api/practica/empresas')).body).toHaveLength(1);
  });
});
