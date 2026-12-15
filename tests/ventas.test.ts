/**
 * Pruebas de ventas: cálculo de totales (sin base) y emisión de documentos contra PostgreSQL.
 * Las de la API se ejecutan solo si existe TEST_DATABASE_URL, y BORRAN todos los datos de esa base.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { readSheet } from 'read-excel-file/node';
import { comoBuffer, entrarComo, prepararApp } from './ayuda.ts';
import { calcularTotales, documentoVentaSchema, netoDeLinea } from '../shared/ventas.ts';

const URL_PRUEBAS = process.env.TEST_DATABASE_URL;

describe('cálculo de ventas', () => {
  it('redondea cada línea al peso y calcula el IVA una vez sobre el neto', () => {
    expect(netoDeLinea({ cantidad: 0.333, precioUnitario: 1000, descuento: 0 })).toBe(333);
    expect(netoDeLinea({ cantidad: 1.5, precioUnitario: 999, descuento: 0 })).toBe(1499);
    expect(netoDeLinea({ cantidad: 3, precioUnitario: 10000, descuento: 500 })).toBe(29500);
    const t = calcularTotales([
      { cantidad: 1, precioUnitario: 105, descuento: 0, exento: false },
      { cantidad: 1, precioUnitario: 105, descuento: 0, exento: false },
      { cantidad: 2, precioUnitario: 5000, descuento: 0, exento: true },
    ]);
    // 210 × 19% = 39,9 → 40. Por línea serían 20 + 20 = 40 también, pero el exento no lleva IVA.
    expect(t).toEqual({ neto: 210, exento: 10000, iva: 40, total: 10250 });
  });

  it('rechaza cantidades con más de 3 decimales y descuentos mayores al monto', () => {
    const base = { tipo: 'boleta', fecha: '2026-12-15' } as const;
    const linea = { descripcion: 'x', cantidad: 1, unidad: 'UN', precioUnitario: 100, descuento: 0, exento: false };
    expect(documentoVentaSchema.safeParse({ ...base, lineas: [linea] }).success).toBe(true);
    expect(documentoVentaSchema.safeParse({ ...base, lineas: [{ ...linea, cantidad: 1.0001 }] }).success).toBe(false);
    expect(documentoVentaSchema.safeParse({ ...base, lineas: [{ ...linea, descuento: 101 }] }).success).toBe(false);
    expect(documentoVentaSchema.safeParse({ ...base, fecha: '2026-02-30', lineas: [linea] }).success).toBe(false);
    // Factura sin cliente y nota de crédito sin documento ni motivo.
    expect(documentoVentaSchema.safeParse({ ...base, tipo: 'factura', lineas: [linea] }).success).toBe(false);
    expect(documentoVentaSchema.safeParse({ ...base, tipo: 'nota_credito', terceroId: 1, lineas: [linea] }).success).toBe(false);
  });
});

describe.skipIf(!URL_PRUEBAS)('Ventas en la API', () => {
  let app: import('express').Express;
  let cerrarDb: () => Promise<void>;
  type Agente = Awaited<ReturnType<typeof entrarComo>>['agente'];
  let vendedor: Agente;
  let contador: Agente;
  let otraEmpresa: Agente;
  let clienteId: number;
  let productoId: number;
  let proveedorId: number;

  const linea = (precio: number, cantidad = 1) => ({
    descripcion: 'Servicio de prueba',
    cantidad,
    unidad: 'UN',
    precioUnitario: precio,
  });

  beforeAll(async () => {
    ({ app, cerrarDb } = await prepararApp(URL_PRUEBAS!));
    const v = await entrarComo(app, { rut: '77123456-9', email: 'ventas@empresa.cl', rol: 'ventas' });
    vendedor = v.agente;
    contador = (await entrarComo(app, { rut: '', email: 'conta@empresa.cl', rol: 'contabilidad', empresaId: v.empresaId })).agente;
    otraEmpresa = (await entrarComo(app, { rut: '96543210-8', email: 'admin@otra.cl', rol: 'administrador' })).agente;
    const c = await vendedor.post('/api/terceros').send({
      rut: '22222222-2',
      razonSocial: 'Cliente Uno SpA',
      giro: 'Comercio',
      direccion: 'Av. Siempre Viva 123',
      comuna: 'Santiago',
      ciudad: 'Santiago',
      esCliente: true,
      plazoPagoDias: 30,
    });
    expect(c.status).toBe(201);
    clienteId = c.body.id;
    const p = await vendedor.post('/api/terceros').send({ rut: '76555444-6', razonSocial: 'Solo Proveedor Ltda', esProveedor: true });
    proveedorId = p.body.id;
    const prod = await vendedor
      .post('/api/productos')
      .send({ codigo: 'P-1', nombre: 'Producto uno', tipo: 'producto', unidad: 'UN', precioNeto: 10000 });
    expect(prod.status).toBe(201);
    productoId = prod.body.id;
  });

  afterAll(async () => {
    await cerrarDb?.();
  });

  it('emite una factura con folio, totales, vencimiento y copia del cliente', async () => {
    const factura = {
      tipo: 'factura',
      fecha: '2026-12-01',
      terceroId: clienteId,
      lineas: [
        { productoId, codigo: 'P-1', descripcion: 'Producto uno', cantidad: 2, unidad: 'UN', precioUnitario: 10000, descuento: 1000 },
        { descripcion: 'Flete exento', cantidad: 1, unidad: 'UN', precioUnitario: 5000, exento: true },
      ],
    };
    // Sin stock del producto no se puede facturar.
    const sinStock = await vendedor.post('/api/ventas').send(factura);
    expect(sinStock.status).toBe(409);
    expect(sinStock.body.error).toMatch(/No hay stock suficiente de P-1/);
    const bodegas = (await vendedor.get('/api/inventario/bodegas')).body as { id: number }[];
    const entrada = await vendedor.post('/api/inventario/movimientos').send({
      tipo: 'entrada',
      fecha: '2026-11-30',
      bodegaId: bodegas[0]!.id,
      lineas: [{ productoId, cantidad: 10, costoUnitario: 6000 }],
    });
    expect(entrada.status).toBe(201);

    const res = await vendedor.post('/api/ventas').send({
      tipo: 'factura',
      fecha: '2026-12-01',
      terceroId: clienteId,
      lineas: [
        { productoId, codigo: 'P-1', descripcion: 'Producto uno', cantidad: 2, unidad: 'UN', precioUnitario: 10000, descuento: 1000 },
        { descripcion: 'Flete exento', cantidad: 1, unidad: 'UN', precioUnitario: 5000, exento: true },
      ],
    });
    expect(res.status).toBe(201);
    expect(res.body).toMatchObject({
      tipo: 'factura',
      folio: 1,
      neto: 19000,
      exento: 5000,
      iva: 3610,
      total: 27610,
      fechaVencimiento: '2026-12-31',
      clienteRazonSocial: 'Cliente Uno SpA',
      saldo: 27610,
    });
    expect(res.body.lineas).toHaveLength(2);
    expect(res.body.lineas[0]).toMatchObject({ monto: 19000, cantidad: 2 });

    const segunda = await vendedor.post('/api/ventas').send({ tipo: 'factura', fecha: '2026-12-02', terceroId: clienteId, lineas: [linea(1000)] });
    expect(segunda.body.folio).toBe(2);
    const boleta = await vendedor.post('/api/ventas').send({ tipo: 'boleta', fecha: '2026-12-02', lineas: [linea(1000)] });
    expect(boleta.status).toBe(201);
    expect(boleta.body.folio).toBe(1);
  });

  it('no factura a un tercero que no es cliente ni sin cliente', async () => {
    const r1 = await vendedor.post('/api/ventas').send({ tipo: 'factura', fecha: '2026-12-03', terceroId: proveedorId, lineas: [linea(100)] });
    expect(r1.status).toBe(400);
    expect(r1.body.campo).toBe('terceroId');
    const r2 = await vendedor.post('/api/ventas').send({ tipo: 'factura', fecha: '2026-12-03', lineas: [linea(100)] });
    expect(r2.status).toBe(400);
  });

  it('convierte una cotización en factura una sola vez y solo anula cotizaciones', async () => {
    const cot = await vendedor.post('/api/ventas').send({ tipo: 'cotizacion', fecha: '2026-12-10', terceroId: clienteId, lineas: [linea(50000)] });
    expect(cot.status).toBe(201);
    expect(cot.body.fechaVencimiento).toBe('2027-01-09');
    const fac = await vendedor
      .post('/api/ventas')
      .send({ tipo: 'factura', fecha: '2026-12-11', terceroId: clienteId, referenciaId: cot.body.id, lineas: [linea(50000)] });
    expect(fac.status).toBe(201);
    expect(fac.body.referencia).toMatchObject({ id: cot.body.id, tipo: 'cotizacion' });
    const otra = await vendedor
      .post('/api/ventas')
      .send({ tipo: 'factura', fecha: '2026-12-11', terceroId: clienteId, referenciaId: cot.body.id, lineas: [linea(50000)] });
    expect(otra.status).toBe(409);
    const detalleCot = await vendedor.get(`/api/ventas/${cot.body.id}`);
    expect(detalleCot.body.derivados).toHaveLength(1);

    expect((await vendedor.post(`/api/ventas/${fac.body.id}/anular`)).status).toBe(409);
    const cot2 = await vendedor.post('/api/ventas').send({ tipo: 'cotizacion', fecha: '2026-12-10', terceroId: clienteId, lineas: [linea(1)] });
    const anulada = await vendedor.post(`/api/ventas/${cot2.body.id}/anular`);
    expect(anulada.status).toBe(200);
    expect(anulada.body.estado).toBe('anulado');
    expect((await vendedor.post(`/api/ventas/${cot2.body.id}/anular`)).status).toBe(409);
    const desdeAnulada = await vendedor
      .post('/api/ventas')
      .send({ tipo: 'factura', fecha: '2026-12-11', terceroId: clienteId, referenciaId: cot2.body.id, lineas: [linea(1)] });
    expect(desdeAnulada.status).toBe(409);
  });

  it('limita las notas de crédito a lo que queda por corregir', async () => {
    const fac = await vendedor.post('/api/ventas').send({ tipo: 'factura', fecha: '2026-12-12', terceroId: clienteId, lineas: [linea(10000)] });
    expect(fac.body.total).toBe(11900);
    // Contabilidad puede emitir notas de crédito, pero no facturas.
    expect(
      (await contador.post('/api/ventas').send({ tipo: 'factura', fecha: '2026-12-12', terceroId: clienteId, lineas: [linea(1)] })).status,
    ).toBe(403);
    const nc1 = await contador.post('/api/ventas').send({
      tipo: 'nota_credito',
      fecha: '2026-12-13',
      terceroId: clienteId,
      referenciaId: fac.body.id,
      motivo: 'Descuento posterior',
      lineas: [linea(4000)],
    });
    expect(nc1.status).toBe(201);
    expect(nc1.body.total).toBe(4760);
    const excede = await contador.post('/api/ventas').send({
      tipo: 'nota_credito',
      fecha: '2026-12-13',
      terceroId: clienteId,
      referenciaId: fac.body.id,
      motivo: 'Otra',
      lineas: [linea(7000)],
    });
    expect(excede.status).toBe(409);
    expect((await vendedor.get(`/api/ventas/${fac.body.id}`)).body.saldo).toBe(11900 - 4760);
    // Una nota de crédito no corrige otra.
    const sobreNc = await contador.post('/api/ventas').send({
      tipo: 'nota_credito',
      fecha: '2026-12-13',
      terceroId: clienteId,
      referenciaId: nc1.body.id,
      motivo: 'x',
      lineas: [linea(1)],
    });
    expect(sobreNc.status).toBe(400);
  });

  it('lista con filtros y no muestra ventas de otra empresa', async () => {
    const todas = (await vendedor.get('/api/ventas')).body as { tipo: string }[];
    expect(todas.length).toBeGreaterThan(5);
    const facturas = (await vendedor.get('/api/ventas?tipo=factura')).body as { tipo: string }[];
    expect(facturas.every((d) => d.tipo === 'factura')).toBe(true);
    const rango = (await vendedor.get('/api/ventas?desde=2026-12-10&hasta=2026-12-11')).body as { fecha: string }[];
    expect(rango.length).toBeGreaterThan(0);
    expect(rango.every((d) => d.fecha >= '2026-12-10' && d.fecha <= '2026-12-11')).toBe(true);
    expect((await vendedor.get('/api/ventas?desde=ayer')).status).toBe(400);

    expect((await otraEmpresa.get('/api/ventas')).body).toEqual([]);
    const id = (todas[0] as unknown as { id: number }).id;
    expect((await otraEmpresa.get(`/api/ventas/${id}`)).status).toBe(404);
    expect((await otraEmpresa.get(`/api/ventas/${id}/pdf`)).status).toBe(404);
    // Tampoco puede usar el cliente de otra empresa.
    const ajeno = await otraEmpresa.post('/api/ventas').send({ tipo: 'factura', fecha: '2026-12-12', terceroId: clienteId, lineas: [linea(1)] });
    expect(ajeno.status).toBe(400);
  });

  it('genera el PDF del documento', async () => {
    const [primera] = (await vendedor.get('/api/ventas?tipo=factura')).body as { id: number; folio: number }[];
    const res = await vendedor.get(`/api/ventas/${primera!.id}/pdf`).buffer(true).parse(comoBuffer);
    expect(res.status).toBe(200);
    expect(res.headers['content-type']).toBe('application/pdf');
    expect(res.headers['content-disposition']).toMatch(/^attachment; filename="?factura-\d+\.pdf/);
    expect((res.body as Buffer).subarray(0, 5).toString()).toBe('%PDF-');
    const enLinea = await vendedor.get(`/api/ventas/${primera!.id}/pdf?ver=1`).buffer(true).parse(comoBuffer);
    expect(enLinea.headers['content-disposition']).toMatch(/^inline/);
  });

  it('exporta el listado a Excel con las notas de crédito en negativo', async () => {
    const res = await vendedor.get('/api/ventas/exportar?tipo=nota_credito').buffer(true).parse(comoBuffer);
    expect(res.status).toBe(200);
    const filas = await readSheet(res.body as Buffer);
    expect(filas[0]).toEqual(['Fecha', 'Documento', 'Folio', 'RUT', 'Cliente', 'Neto', 'Exento', 'IVA', 'Total', 'Estado']);
    expect(filas[1]).toEqual(['13-12-2026', 'Nota de crédito', 1, '22.222.222-2', 'Cliente Uno SpA', -4000, 0, -760, -4760, 'Emitido']);
  });
});
