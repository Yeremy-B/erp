/**
 * Pruebas de reportes: IVA con remanente y antigüedad de saldos (sin base), y libros, por
 * cobrar, estado de resultados y balance general contra PostgreSQL. Las de la API se ejecutan
 * solo si existe TEST_DATABASE_URL, y BORRAN todos los datos de esa base.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { readSheet } from 'read-excel-file/node';
import { comoBuffer, entrarComo, prepararApp } from './ayuda.ts';
import { agruparCuentas, antiguedadDeSaldos, calcularIvaMensual, diasDeAtraso, tramoDe } from '../shared/reportes.ts';
import { hoyIso } from '../shared/formato.ts';

const URL_PRUEBAS = process.env.TEST_DATABASE_URL;

describe('reglas de los reportes', () => {
  it('arrastra el remanente de IVA de un mes al siguiente', () => {
    const meses = calcularIvaMensual(
      [
        { periodo: '2026-01', debito: 100, credito: 300 },
        { periodo: '2026-02', debito: 500, credito: 100 },
        { periodo: '2026-03', debito: 50, credito: 0 },
      ],
      20,
    );
    expect(meses.map((m) => [m.remanenteAnterior, m.aPagar, m.remanente])).toEqual([
      [20, 0, 220],
      [220, 180, 0],
      [0, 50, 0],
    ]);
  });

  it('reparte los saldos por días de atraso', () => {
    expect(diasDeAtraso(null, '2026-12-15')).toBe(0);
    expect(diasDeAtraso('2026-12-15', '2026-12-15')).toBe(0);
    expect(diasDeAtraso('2026-11-15', '2026-12-15')).toBe(30);
    expect([0, 1, 30, 31, 61, 91].map(tramoDe)).toEqual(['por_vencer', 'd1_30', 'd1_30', 'd31_60', 'd61_90', 'mas_90']);
    const { filas, totales } = antiguedadDeSaldos(
      [
        { id: 1, folio: 1, fecha: '2026-01-01', fechaVencimiento: '2026-01-31', rut: '1-9', razonSocial: 'A', total: 100, saldo: 100 },
        { id: 2, folio: 2, fecha: '2026-12-01', fechaVencimiento: '2026-12-31', rut: '1-9', razonSocial: 'A', total: 50, saldo: 40 },
        { id: 3, folio: 3, fecha: '2026-11-01', fechaVencimiento: '2026-12-01', rut: '2-7', razonSocial: 'B', total: 500, saldo: 500 },
      ],
      '2026-12-15',
    );
    expect(filas.map((f) => [f.rut, f.total, f.por_vencer, f.d1_30, f.mas_90])).toEqual([
      ['2-7', 500, 0, 500, 0],
      ['1-9', 140, 40, 0, 100],
    ]);
    expect(totales).toMatchObject({ documentos: 3, total: 640 });
  });

  it('agrupa cuentas bajo su grupo más cercano', () => {
    const grupos = agruparCuentas(
      [
        { codigo: '1.1.02', nombre: 'Banco', monto: 10 },
        { codigo: '1.2.01', nombre: 'Muebles', monto: 5 },
        { codigo: '1.1.01', nombre: 'Caja', monto: 3 },
        { codigo: '1.9', nombre: 'Suelta', monto: 1 },
        { codigo: '1.1.03', nombre: 'Clientes', monto: 0 },
      ],
      [
        { codigo: '1', nombre: 'ACTIVO' },
        { codigo: '1.1', nombre: 'Activo circulante' },
        { codigo: '1.2', nombre: 'Activo fijo' },
      ],
      { codigo: '1', nombre: 'Activo' },
    );
    expect(grupos.map((g) => [g.codigo, g.total, g.cuentas.map((c) => c.codigo)])).toEqual([
      ['1', 1, ['1.9']],
      ['1.1', 13, ['1.1.01', '1.1.02']],
      ['1.2', 5, ['1.2.01']],
    ]);
  });
});

describe.skipIf(!URL_PRUEBAS)('Reportes en la API', () => {
  let app: import('express').Express;
  let cerrarDb: () => Promise<void>;
  type Agente = Awaited<ReturnType<typeof entrarComo>>['agente'];
  let admin: Agente;
  let vendedor: Agente;
  let cuenta: Record<string, number>;
  let clienteId: number;
  let facturaAntigua: number;

  const descargar = (agente: Agente, ruta: string) => agente.get(ruta).buffer(true).parse(comoBuffer);
  const hoy = hoyIso();

  beforeAll(async () => {
    ({ app, cerrarDb } = await prepararApp(URL_PRUEBAS!));
    const a = await entrarComo(app, { rut: '76555111-0', email: 'admin@reportes.cl', rol: 'administrador' });
    admin = a.agente;
    vendedor = (await entrarComo(app, { rut: '', email: 'ventas@reportes.cl', rol: 'ventas', empresaId: a.empresaId })).agente;
    const plan = (await admin.post('/api/cuentas/plan-base')).body as { id: number; codigo: string }[];
    cuenta = Object.fromEntries(plan.map((c) => [c.codigo, c.id]));
    clienteId = (await admin.post('/api/terceros').send({ rut: '11111111-1', razonSocial: 'Cliente Uno', esCliente: true })).body.id;
  });

  afterAll(async () => {
    await cerrarDb?.();
  });

  const factura = (fecha: string, precio: number, tipo = 'factura') =>
    admin.post('/api/ventas').send({
      tipo,
      fecha,
      terceroId: clienteId,
      lineas: [{ descripcion: 'Servicio', cantidad: 1, unidad: 'UN', precioUnitario: precio }],
    });

  it('arma el libro de ventas del mes con las notas de crédito restando', async () => {
    const f1 = await factura('2026-03-10', 100000);
    expect(f1.status).toBe(201);
    facturaAntigua = f1.body.id;
    await factura('2026-03-12', 20000, 'boleta');
    const nc = await admin.post('/api/ventas').send({
      tipo: 'nota_credito',
      fecha: '2026-03-15',
      terceroId: clienteId,
      referenciaId: facturaAntigua,
      motivo: 'Rebaja',
      lineas: [{ descripcion: 'Rebaja', cantidad: 1, unidad: 'UN', precioUnitario: 10000 }],
    });
    expect(nc.status).toBe(201);
    await factura('2026-04-01', 50000);

    const libro = (await vendedor.get('/api/reportes/libro-ventas?periodo=2026-03')).body;
    expect(libro.documentos.map((d: { tipo: string; total: number }) => [d.tipo, d.total])).toEqual([
      ['factura', 119000],
      ['boleta', 23800],
      ['nota_credito', -11900],
    ]);
    expect(libro.totales).toMatchObject({ cantidad: 3, neto: 110000, iva: 20900, total: 130900 });
    expect((await vendedor.get('/api/reportes/libro-ventas?periodo=2026-13')).status).toBe(400);

    const hoja = await readSheet((await descargar(vendedor, '/api/reportes/libro-ventas/exportar?periodo=2026-03')).body as Buffer);
    expect(hoja[0]).toEqual(['Tipo', 'Folio', 'Fecha', 'RUT', 'Cliente', 'Exento', 'Neto', 'IVA', 'Total']);
    expect(hoja.at(-1)?.slice(5)).toEqual([0, 110000, 20900, 130900]);
  });

  it('resume el IVA mes a mes con remanente', async () => {
    expect((await vendedor.get('/api/reportes/iva?anio=2026')).status).toBe(403);
    const proveedorId = (await admin.post('/api/terceros').send({ rut: '77555666-8', razonSocial: 'Proveedora', esProveedor: true })).body.id;
    // Abril: compra grande que deja remanente para mayo.
    await admin.post('/api/compras').send({
      tipo: 'factura',
      folio: 10,
      fecha: '2026-04-05',
      terceroId: proveedorId,
      lineas: [{ descripcion: 'Arriendo', cantidad: 1, unidad: 'UN', precioUnitario: 100000 }],
    });
    const iva = (await admin.get('/api/reportes/iva?anio=2026')).body;
    const mes = (p: string) => iva.meses.find((m: { periodo: string }) => m.periodo === p);
    expect(mes('2026-03')).toMatchObject({ debito: 20900, credito: 0, aPagar: 20900, remanente: 0 });
    expect(mes('2026-04')).toMatchObject({ debito: 9500, credito: 19000, aPagar: 0, remanente: 9500 });
    expect(mes('2026-05')).toMatchObject({ remanenteAnterior: 9500, aPagar: 0, remanente: 9500 });
    const hoja = await readSheet((await descargar(admin, '/api/reportes/iva/exportar?anio=2026')).body as Buffer);
    expect(hoja[0]?.[0]).toBe('Mes');
  });

  it('muestra lo por cobrar por cliente y antigüedad', async () => {
    const reciente = await factura(hoy, 10000);
    await vendedor.post(`/api/ventas/${facturaAntigua}/cobros`).send({ fecha: '2026-04-10', monto: 7000, medio: 'transferencia' });
    const r = (await vendedor.get('/api/reportes/por-cobrar')).body;
    // Factura de marzo: 119.000 − 11.900 de nota de crédito − 7.000 cobrados.
    expect(r.documentos.find((d: { id: number }) => d.id === facturaAntigua).saldo).toBe(100100);
    expect(r.documentos.find((d: { id: number }) => d.id === reciente.body.id).saldo).toBe(11900);
    expect(r.filas).toHaveLength(1);
    expect(r.filas[0]).toMatchObject({ rut: '11111111-1', documentos: 3, total: 100100 + 59500 + 11900, mas_90: 100100 + 59500, por_vencer: 11900 });

    const hoja = await readSheet((await descargar(vendedor, '/api/reportes/por-cobrar/exportar')).body as Buffer);
    expect(hoja[0]).toEqual(['RUT', 'Cliente', 'Documentos', 'Por vencer', '1 a 30 días', '31 a 60 días', '61 a 90 días', 'Más de 90 días', 'Total']);
    const pagar = (await vendedor.get('/api/reportes/por-pagar')).body;
    expect(pagar.totales.total).toBe(119000);

    const t = (await vendedor.get('/api/reportes/tablero')).body;
    expect(t.porCobrar).toMatchObject({ total: 171500, vencido: 159600, documentos: 3 });
    expect(t.porPagar.total).toBe(119000);
  });

  it('arma el estado de resultados y el balance general que cuadra', async () => {
    const configuracion = (await admin.get('/api/contabilidad/configuracion')).body.cuentas;
    await admin.put('/api/contabilidad/configuracion').send(configuracion);
    await admin.post('/api/contabilidad/asientos').send({
      fecha: '2025-12-01',
      glosa: 'Capital y gasto del año anterior',
      lineas: [
        { cuentaId: cuenta['1.1.02'], debe: 1_000_000 },
        { cuentaId: cuenta['3.1.01'], haber: 1_000_000 },
        { cuentaId: cuenta['4.1.05'], debe: 200_000 },
        { cuentaId: cuenta['1.1.02'], haber: 200_000 },
      ],
    });
    for (const periodo of ['2026-03', '2026-04']) {
      expect((await admin.post('/api/contabilidad/centralizar').send({ periodo })).status).toBe(200);
    }

    expect((await vendedor.get('/api/reportes/resultados')).status).toBe(403);
    const r = (await admin.get('/api/reportes/resultados?desde=2026-01-01&hasta=2026-12-31')).body;
    // Ventas: 110.000 (marzo) + 50.000 (abril). Gastos: arriendo de abril 100.000 en gastos de compras.
    expect(r).toMatchObject({ totalIngresos: 160000, costoVentas: 0, margenBruto: 160000, totalGastos: 100000, resultado: 60000 });
    expect(r.ingresos[0].cuentas).toEqual([{ codigo: '5.1.01', nombre: 'Ventas', monto: 160000 }]);

    const b = (await admin.get('/api/reportes/balance-general?hasta=2026-12-31')).body;
    expect(b.resultadoEjercicio).toBe(60000);
    expect(b.resultadoAnteriorSinCerrar).toBe(-200000);
    expect(b.totalActivo).toBe(b.totalPasivoPatrimonio);
    expect(b.activo.map((g: { codigo: string }) => g.codigo)).toEqual(['1.1']);

    const hoja = await readSheet((await descargar(admin, '/api/reportes/balance-general/exportar?hasta=2026-12-31')).body as Buffer);
    expect(hoja.at(-1)).toEqual([null, 'TOTAL PASIVO Y PATRIMONIO', b.totalPasivoPatrimonio]);
    const er = await readSheet((await descargar(admin, '/api/reportes/resultados/exportar?desde=2026-01-01&hasta=2026-12-31')).body as Buffer);
    expect(er.at(-1)).toEqual([null, 'UTILIDAD DEL PERÍODO', 60000]);
  });
});
