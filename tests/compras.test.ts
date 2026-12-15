/**
 * Pruebas de compras: cálculo de totales (sin base) y registro, pagos, notas de crédito y
 * anulaciones contra PostgreSQL. Las de la API se ejecutan solo si existe TEST_DATABASE_URL,
 * y BORRAN todos los datos de esa base.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { readSheet } from 'read-excel-file/node';
import { comoBuffer, entrarComo, prepararApp } from './ayuda.ts';
import { documentoCompraSchema, totalesDeCompra } from '../shared/compras.ts';

const URL_PRUEBAS = process.env.TEST_DATABASE_URL;

const linea = (cantidad: number, precioUnitario: number, extra: Record<string, unknown> = {}) => ({
  descripcion: 'Artículo',
  cantidad,
  unidad: 'UN',
  precioUnitario,
  ...extra,
});

describe('cálculos de compras', () => {
  it('usa el IVA del documento si difiere en pocos pesos', () => {
    const lineas = [{ ...linea(3, 333), descuento: 0, exento: false }];
    expect(totalesDeCompra({ lineas, iva: null })).toEqual({ neto: 999, exento: 0, iva: 190, total: 1189 });
    expect(totalesDeCompra({ lineas, iva: 192 })).toEqual({ neto: 999, exento: 0, iva: 192, total: 1191 });
  });

  it('valida el documento antes de guardarlo', () => {
    const base = { tipo: 'factura', folio: 1, fecha: '2026-12-01', terceroId: 1, lineas: [linea(1, 1000)] };
    expect(documentoCompraSchema.safeParse(base).success).toBe(true);
    expect(documentoCompraSchema.safeParse({ ...base, iva: 300 }).success).toBe(false);
    expect(documentoCompraSchema.safeParse({ ...base, fechaVencimiento: '2026-11-30' }).success).toBe(false);
    const nc = documentoCompraSchema.safeParse({ ...base, tipo: 'nota_credito' });
    expect(nc.success).toBe(false);
    expect(nc.error?.issues.map((i) => i.path.join('.'))).toEqual(['referenciaId', 'motivo']);
  });
});

describe.skipIf(!URL_PRUEBAS)('Compras en la API', () => {
  let app: import('express').Express;
  let cerrarDb: () => Promise<void>;
  type Agente = Awaited<ReturnType<typeof entrarComo>>['agente'];
  let admin: Agente;
  let contador: Agente;
  let vendedor: Agente;
  let otraEmpresa: Agente;
  let proveedorId: number;
  let otroProveedorId: number;
  let soloClienteId: number;
  let tornilloId: number;
  let servicioId: number;
  let facturaId: number;

  const stock = async () => {
    const filas = (await admin.get('/api/inventario/existencias')).body as { productoId: number; cantidad: number; valor: number }[];
    return filas.filter((f) => f.productoId === tornilloId).reduce((s, f) => ({ cantidad: s.cantidad + f.cantidad, valor: s.valor + f.valor }), { cantidad: 0, valor: 0 });
  };

  const factura = (folio: number, cantidad = 10, extra: Record<string, unknown> = {}) =>
    contador.post('/api/compras').send({
      tipo: 'factura',
      folio,
      fecha: '2026-12-01',
      terceroId: proveedorId,
      lineas: [linea(cantidad, 5000, { productoId: tornilloId, descripcion: 'Tornillos', descuento: 1000 })],
      ...extra,
    });

  beforeAll(async () => {
    ({ app, cerrarDb } = await prepararApp(URL_PRUEBAS!));
    const a = await entrarComo(app, { rut: '76111222-8', email: 'admin@compras.cl', rol: 'administrador' });
    admin = a.agente;
    contador = (await entrarComo(app, { rut: '', email: 'conta@compras.cl', rol: 'contabilidad', empresaId: a.empresaId })).agente;
    vendedor = (await entrarComo(app, { rut: '', email: 'ventas@compras.cl', rol: 'ventas', empresaId: a.empresaId })).agente;
    otraEmpresa = (await entrarComo(app, { rut: '76333444-9', email: 'admin@otra-compras.cl', rol: 'administrador' })).agente;
    proveedorId = (await admin.post('/api/terceros').send({ rut: '77555666-8', razonSocial: 'Ferretería Proveedora', esProveedor: true, plazoPagoDias: 30 })).body.id;
    otroProveedorId = (await admin.post('/api/terceros').send({ rut: '78999000-K', razonSocial: 'Otra Proveedora', esProveedor: true })).body.id;
    soloClienteId = (await admin.post('/api/terceros').send({ rut: '11111111-1', razonSocial: 'Solo Cliente', esCliente: true })).body.id;
    tornilloId = (await admin.post('/api/productos').send({ codigo: 'TOR-1', nombre: 'Caja de tornillos', tipo: 'producto', precioNeto: 9000 })).body.id;
    servicioId = (await admin.post('/api/productos').send({ codigo: 'FLE-1', nombre: 'Flete', tipo: 'servicio', precioNeto: 1 })).body.id;
  });

  afterAll(async () => {
    await cerrarDb?.();
  });

  it('registra una factura, calcula el vencimiento y hace entrar la mercadería al costo neto', async () => {
    expect((await factura(100)).status).toBe(201);
    // ventas no registra compras
    const r = await vendedor.post('/api/compras').send({ tipo: 'factura', folio: 1, fecha: '2026-12-01', terceroId: proveedorId, lineas: [linea(1, 1)] });
    expect(r.status).toBe(403);

    const res = await contador.post('/api/compras').send({
      tipo: 'factura',
      folio: 5521,
      fecha: '2026-12-02',
      terceroId: proveedorId,
      iva: 13114,
      lineas: [
        linea(10, 5000, { productoId: tornilloId, descripcion: 'Tornillos', descuento: 1000 }),
        linea(1, 20000, { productoId: servicioId, descripcion: 'Flete' }),
        linea(1, 3000, { descripcion: 'Seguro', exento: true }),
      ],
    });
    expect(res.status).toBe(201);
    facturaId = res.body.id;
    // Neto 49.000 + 20.000 = 69.000; IVA calculado 13.110, el papel dice 13.114.
    expect(res.body).toMatchObject({ neto: 69000, exento: 3000, iva: 13114, total: 85114, fechaVencimiento: '2027-01-01', saldo: 85114 });
    expect(res.body.bodega).toMatchObject({ codigo: 'PRINCIPAL' });
    // 10 de la factura 100 a $49.000 y 10 de esta a $49.000.
    expect(await stock()).toEqual({ cantidad: 20, valor: 98000 });

    const kardex = (await admin.get(`/api/inventario/kardex/${tornilloId}`)).body;
    expect(kardex.movimientos.at(-1)).toMatchObject({ tipo: 'compra', cantidad: 10, costo: 49000, documentoCompraId: facturaId });
  });

  it('no registra dos veces el mismo documento ni a quien no es proveedor', async () => {
    const repetida = await factura(5521);
    expect(repetida.status).toBe(409);
    expect(repetida.body.error).toMatch(/Ya registraste/);
    // El mismo folio de otro proveedor es otro documento.
    expect((await factura(5521, 1, { terceroId: otroProveedorId, lineas: [linea(1, 1000)] })).status).toBe(201);
    expect((await factura(7, 1, { terceroId: soloClienteId })).status).toBe(400);
    expect((await factura(8, 1, { iva: 1 })).status).toBe(400);
  });

  it('registra pagos sin pasar del saldo y permite eliminarlos', async () => {
    const pagar = (monto: number, quien = contador) =>
      quien.post(`/api/compras/${facturaId}/pagos`).send({ fecha: '2026-12-10', monto, medio: 'transferencia', referencia: 'TRF-1' });
    expect((await pagar(1000, vendedor)).status).toBe(403);
    const r = await pagar(50000);
    expect(r.status).toBe(201);
    expect(r.body).toMatchObject({ totalPagado: 50000, saldo: 35114 });
    expect(r.body.pagos).toHaveLength(1);
    const demas = await pagar(35115);
    expect(demas.status).toBe(409);
    expect(demas.body.error).toMatch(/35\.114/);
    const borrar = await admin.delete(`/api/compras/${facturaId}/pagos/${r.body.pagos[0].id}`);
    expect(borrar.status).toBe(200);
    expect(borrar.body).toMatchObject({ totalPagado: 0, saldo: 85114 });
    expect((await pagar(20000)).status).toBe(201);
  });

  it('la nota de crédito rebaja el saldo y devuelve la mercadería al costo de entrada', async () => {
    const nc = (folio: number, cantidad: number, precio = 4900, devuelveStock = true) =>
      contador.post('/api/compras').send({
        tipo: 'nota_credito',
        folio,
        fecha: '2026-12-05',
        terceroId: proveedorId,
        referenciaId: facturaId,
        motivo: 'Devolución',
        devuelveStock,
        lineas: [linea(cantidad, precio, { productoId: tornilloId, descripcion: 'Tornillos' })],
      });
    expect((await nc(1, 11)).status).toBe(409);
    const r = await nc(1, 4);
    expect(r.status).toBe(201);
    // 4 × 4.900 = 19.600; sale al costo con que entró: 49.000 × 4 / 10.
    expect(await stock()).toEqual({ cantidad: 16, valor: 78400 });
    const fact = (await admin.get(`/api/compras/${facturaId}`)).body;
    expect(fact).toMatchObject({ totalNotasCredito: 23324, totalPagado: 20000, saldo: 85114 - 23324 - 20000 });
    // El listado y el tope de los pagos usan el mismo saldo, con notas de crédito y pagos.
    const enLista = ((await admin.get('/api/compras?buscar=5521')).body as { id: number; saldo: number }[]).find((d) => d.id === facturaId);
    expect(enLista?.saldo).toBe(fact.saldo);
    const sobrePago = await contador
      .post(`/api/compras/${facturaId}/pagos`)
      .send({ fecha: '2026-12-10', monto: fact.saldo + 1, medio: 'transferencia' });
    expect(sobrePago.status).toBe(409);
    expect((await nc(2, 7)).status).toBe(409);
    // Una rebaja de precio no mueve stock, pero no puede superar lo que queda de la factura.
    expect((await nc(3, 100, 1000, false)).status).toBe(409);
    expect((await nc(3, 1, 1000, false)).status).toBe(201);
    expect(await stock()).toEqual({ cantidad: 16, valor: 78400 });
  });

  it('anula en orden y deja la bodega como estaba', async () => {
    const anular = (id: number, motivo = 'Registrada por error') => contador.post(`/api/compras/${id}/anular`).send({ motivo });
    const conNotas = await anular(facturaId);
    expect(conNotas.status).toBe(409);
    expect(conNotas.body.error).toMatch(/nota de crédito/);

    const notas = (await admin.get(`/api/compras/${facturaId}`)).body.notasCredito as { id: number }[];
    for (const n of notas) expect((await anular(n.id)).status).toBe(200);
    expect(await stock()).toEqual({ cantidad: 20, valor: 98000 });

    const conPagos = await anular(facturaId);
    expect(conPagos.status).toBe(409);
    expect(conPagos.body.error).toMatch(/pagos/);
    const pagos = (await admin.get(`/api/compras/${facturaId}`)).body.pagos as { id: number }[];
    for (const p of pagos) await admin.delete(`/api/compras/${facturaId}/pagos/${p.id}`);
    const ok = await anular(facturaId);
    expect(ok.status).toBe(200);
    expect(ok.body).toMatchObject({ estado: 'anulado', motivoAnulacion: 'Registrada por error', saldo: 0 });
    expect(await stock()).toEqual({ cantidad: 10, valor: 49000 });
    expect((await anular(facturaId)).status).toBe(409);
    // Anulada, el folio se puede volver a registrar.
    expect((await factura(5521)).status).toBe(201);
  });

  it('no anula una compra cuya mercadería ya se vendió', async () => {
    const r = await factura(900, 2, { terceroId: otroProveedorId });
    expect(r.status).toBe(201);
    const clienteId = (await admin.post('/api/terceros').send({ rut: '22222222-2', razonSocial: 'Cliente', esCliente: true })).body.id;
    const venta = await admin.post('/api/ventas').send({
      tipo: 'factura',
      fecha: '2026-12-03',
      terceroId: clienteId,
      lineas: [linea((await stock()).cantidad, 9000, { productoId: tornilloId })],
    });
    expect(venta.status).toBe(201);
    const anular = await contador.post(`/api/compras/${r.body.id}/anular`).send({ motivo: 'Error' });
    expect(anular.status).toBe(409);
    expect(anular.body.error).toMatch(/ya salió/);
  });

  it('lista lo pendiente por pagar y exporta a Excel', async () => {
    const pendientes = (await vendedor.get('/api/compras/por-pagar')).body;
    expect(pendientes.hoy).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(pendientes.documentos.every((d: { saldo: number }) => d.saldo > 0)).toBe(true);
    expect(pendientes.documentos.find((d: { id: number }) => d.id === facturaId)).toBeUndefined();

    const filtrada = (await admin.get(`/api/compras?terceroId=${otroProveedorId}`)).body as { folio: number }[];
    expect(filtrada.map((d) => d.folio).sort((x, y) => x - y)).toEqual([900, 5521]);
    expect((await admin.get('/api/compras?buscar=5521')).body).toHaveLength(3);

    const libro = await admin.get('/api/compras/exportar').buffer(true).parse(comoBuffer);
    expect(libro.status).toBe(200);
    const filas = await readSheet(libro.body as Buffer);
    expect(filas[0]).toContain('Saldo por pagar');
    const anulada = filas.find((f) => f[2] === 5521 && f[11] === 'Anulado')!;
    expect(anulada[8]).toBe(0);

    const porPagar = await admin.get('/api/compras/por-pagar/exportar').buffer(true).parse(comoBuffer);
    expect(porPagar.status).toBe(200);
    expect((await readSheet(porPagar.body as Buffer))[0]).toEqual(['RUT', 'Proveedor', 'Folio', 'Fecha', 'Vence', 'Días vencida', 'Total', 'Saldo']);
  });

  it('separa las compras por empresa', async () => {
    expect((await otraEmpresa.get('/api/compras')).body).toEqual([]);
    expect((await otraEmpresa.get(`/api/compras/${facturaId}`)).status).toBe(404);
    const ajena = await otraEmpresa.post('/api/compras').send({
      tipo: 'factura',
      folio: 1,
      fecha: '2026-12-01',
      terceroId: proveedorId,
      lineas: [linea(1, 1000)],
    });
    expect(ajena.status).toBe(400);
    expect((await otraEmpresa.post(`/api/compras/${facturaId}/pagos`).send({ fecha: '2026-12-10', monto: 1, medio: 'efectivo' })).status).toBe(404);
  });
});
