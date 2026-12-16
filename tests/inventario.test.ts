/**
 * Pruebas de inventario: costo promedio (sin base) y movimientos contra PostgreSQL.
 * Las de la API se ejecutan solo si existe TEST_DATABASE_URL, y BORRAN todos los datos de esa base.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import writeXlsxFile, { type Row } from 'write-excel-file/node';
import { readSheet } from 'read-excel-file/node';
import { comoBuffer, entrarComo, prepararApp } from './ayuda.ts';
import { costoDeSalida, costoDeSalidaPromedio, costoPromedio, diferenciaAlCubrir, proporcion, valorDeCantidad } from '../shared/inventario.ts';
import { parsearCantidad } from '../shared/celdas.ts';

const URL_PRUEBAS = process.env.TEST_DATABASE_URL;

async function xlsx(filas: (string | number | null)[][]): Promise<Buffer> {
  const archivo = writeXlsxFile(filas.map((f) => f.map((v) => (v === null ? null : { value: v }))) as Row[]);
  return (await (archivo as unknown as { toBuffer(): Promise<Buffer> }).toBuffer()) as Buffer;
}

describe('cálculos de inventario', () => {
  it('valoriza y saca al costo promedio sin perder pesos', () => {
    expect(valorDeCantidad(1500, 999)).toBe(1499);
    // 3 unidades por $1.000: sacar 1 cuesta 333, sacar 3 cuesta todo.
    expect(costoDeSalida(1000, 3000, 1000)).toBe(333);
    expect(costoDeSalida(3000, 3000, 1000)).toBe(1000);
    expect(costoDeSalida(2000, 3000, 1000)).toBe(667);
  });

  it('costea las ventas sin stock y corrige al llegar la mercadería', () => {
    expect(proporcion(1000, 1, 3)).toBe(333);
    expect(proporcion(-1000, 2, 3)).toBe(-667);
    expect(proporcion(-30000, 1000, -3000)).toBe(10000);
    // Hay 2 a $10.000 y se venden 5: las 3 que faltan salen al mismo promedio.
    expect(costoDeSalidaPromedio(5000, 2000, 20000, null)).toBe(50000);
    // Ya en -3 (valor -30.000), otra venta sale a $10.000.
    expect(costoDeSalidaPromedio(1000, -3000, -30000, null)).toBe(10000);
    // Sin stock valorizado, al último costo conocido; si nunca tuvo, a cero.
    expect(costoDeSalidaPromedio(2000, 0, 0, { valor: 9000, milesimas: 3000 })).toBe(6000);
    expect(costoDeSalidaPromedio(2000, 0, 0, null)).toBe(0);
    // Llegan 10 a $12.000 con -4 en stock costeado a $10.000: lo vendido costó 8.000 más.
    expect(diferenciaAlCubrir(10000, 120000, -4000, -40000)).toBe(8000);
    // Llegan solo 2 de las 4: se corrige la mitad.
    expect(diferenciaAlCubrir(2000, 24000, -4000, -40000)).toBe(4000);
    expect(diferenciaAlCubrir(2000, 24000, 1000, 10000)).toBe(0);
    expect(costoPromedio(-3, -30000)).toBe(10000);
    expect(costoPromedio(0, 500)).toBe(0);
  });

  it('lee cantidades escritas a la chilena', () => {
    expect(parsearCantidad('1,5')).toBe(1.5);
    expect(parsearCantidad('1.234,5')).toBe(1234.5);
    expect(parsearCantidad('1.234')).toBe(1234);
    expect(parsearCantidad(2.25)).toBe(2.25);
    expect(parsearCantidad('0')).toBeNull();
    expect(parsearCantidad('1,2345')).toBeNull();
    expect(parsearCantidad('diez')).toBeNull();
  });
});

describe.skipIf(!URL_PRUEBAS)('Inventario en la API', () => {
  let app: import('express').Express;
  let cerrarDb: () => Promise<void>;
  type Agente = Awaited<ReturnType<typeof entrarComo>>['agente'];
  let admin: Agente;
  let vendedor: Agente;
  let otraEmpresa: Agente;
  let principal: number;
  let sala: number;
  let martilloId: number;
  let servicioId: number;
  let clienteId: number;

  const stock = async (productoId: number) => {
    const filas = (await admin.get('/api/inventario/existencias')).body as { productoId: number; bodegaId: number; cantidad: number; costoPromedio: number; valor: number }[];
    return filas.filter((f) => f.productoId === productoId);
  };

  beforeAll(async () => {
    ({ app, cerrarDb } = await prepararApp(URL_PRUEBAS!));
    const a = await entrarComo(app, { rut: '77123456-9', email: 'admin@inv.cl', rol: 'administrador' });
    admin = a.agente;
    vendedor = (await entrarComo(app, { rut: '', email: 'ventas@inv.cl', rol: 'ventas', empresaId: a.empresaId })).agente;
    otraEmpresa = (await entrarComo(app, { rut: '96543210-8', email: 'admin@otra-inv.cl', rol: 'administrador' })).agente;
    martilloId = (await admin.post('/api/productos').send({ codigo: 'MAR-1', nombre: 'Martillo', tipo: 'producto', precioNeto: 8000 })).body.id;
    servicioId = (await admin.post('/api/productos').send({ codigo: 'SER-1', nombre: 'Instalación', tipo: 'servicio', precioNeto: 20000 })).body.id;
    clienteId = (await admin.post('/api/terceros').send({ rut: '22222222-2', razonSocial: 'Cliente Inventario', esCliente: true })).body.id;
  });

  afterAll(async () => {
    await cerrarDb?.();
  });

  it('crea la bodega principal y solo administración crea otras', async () => {
    const lista = (await vendedor.get('/api/inventario/bodegas')).body as { id: number; codigo: string }[];
    expect(lista).toHaveLength(1);
    expect(lista[0]!.codigo).toBe('PRINCIPAL');
    principal = lista[0]!.id;
    expect((await vendedor.post('/api/inventario/bodegas').send({ codigo: 'SALA', nombre: 'Sala de ventas' })).status).toBe(403);
    const r = await admin.post('/api/inventario/bodegas').send({ codigo: 'sala', nombre: 'Sala de ventas' });
    expect(r.status).toBe(201);
    expect(r.body.codigo).toBe('SALA');
    sala = r.body.id;
    expect((await admin.post('/api/inventario/bodegas').send({ codigo: 'SALA', nombre: 'Otra' })).status).toBe(409);
  });

  it('carga el inventario inicial desde Excel una sola vez', async () => {
    const archivo = await xlsx([
      ['Bodega', 'Código', 'Cantidad', 'Costo unitario'],
      ['PRINCIPAL', 'MAR-1', 10, 5000],
      ['', 'SER-1', 1, 100],
      ['NO-EXISTE', 'MAR-1', 1, 100],
    ]);
    const revisar = await admin.post('/api/inventario/inventario-inicial/importar?modo=revisar').attach('archivo', archivo, 'inicial.xlsx');
    expect(revisar.status).toBe(200);
    expect(revisar.body.errores.map((e: { fila: number }) => e.fila)).toEqual([3, 4]);
    expect((await stock(martilloId)).length).toBe(0);

    const bueno = await xlsx([
      ['Bodega', 'Código', 'Cantidad', 'Costo unitario'],
      ['PRINCIPAL', 'MAR-1', 10, 5000],
    ]);
    const guardar = await admin.post('/api/inventario/inventario-inicial/importar?modo=guardar&fecha=2026-12-01').attach('archivo', bueno, 'inicial.xlsx');
    expect(guardar.status).toBe(200);
    expect(guardar.body.guardado).toBe(true);
    expect(await stock(martilloId)).toEqual([
      expect.objectContaining({ bodegaId: principal, cantidad: 10, costoPromedio: 5000, valor: 50000 }),
    ]);
    const otraVez = await admin.post('/api/inventario/inventario-inicial/importar?modo=guardar').attach('archivo', bueno, 'inicial.xlsx');
    expect(otraVez.status).toBe(422);
  });

  it('recalcula el costo promedio con una entrada y traspasa sin cambiarlo', async () => {
    const entrada = await vendedor.post('/api/inventario/movimientos').send({
      tipo: 'entrada',
      fecha: '2026-12-02',
      bodegaId: principal,
      lineas: [{ productoId: martilloId, cantidad: 5, costoUnitario: 8000 }],
    });
    expect(entrada.status).toBe(201);
    // (10 × 5.000 + 5 × 8.000) / 15 = 6.000
    expect((await stock(martilloId))[0]).toMatchObject({ cantidad: 15, costoPromedio: 6000, valor: 90000 });

    const traspaso = await vendedor.post('/api/inventario/movimientos').send({
      tipo: 'traspaso',
      fecha: '2026-12-03',
      bodegaId: principal,
      bodegaDestinoId: sala,
      lineas: [{ productoId: martilloId, cantidad: 4 }],
    });
    expect(traspaso.status).toBe(201);
    const filas = await stock(martilloId);
    expect(filas.find((f) => f.bodegaId === principal)).toMatchObject({ cantidad: 11, costoPromedio: 6000, valor: 66000 });
    expect(filas.find((f) => f.bodegaId === sala)).toMatchObject({ cantidad: 4, costoPromedio: 6000, valor: 24000 });
  });

  it('no deja salir más de lo que hay ni mover servicios', async () => {
    const salida = await vendedor.post('/api/inventario/movimientos').send({
      tipo: 'salida',
      fecha: '2026-12-04',
      bodegaId: sala,
      nota: 'Merma',
      lineas: [{ productoId: martilloId, cantidad: 5 }],
    });
    expect(salida.status).toBe(409);
    expect(salida.body.error).toMatch(/hay 4/);
    const sinMotivo = await vendedor.post('/api/inventario/movimientos').send({
      tipo: 'salida',
      fecha: '2026-12-04',
      bodegaId: sala,
      lineas: [{ productoId: martilloId, cantidad: 1 }],
    });
    expect(sinMotivo.status).toBe(400);
    const servicio = await vendedor.post('/api/inventario/movimientos').send({
      tipo: 'entrada',
      fecha: '2026-12-04',
      bodegaId: sala,
      lineas: [{ productoId: servicioId, cantidad: 1, costoUnitario: 1 }],
    });
    expect(servicio.status).toBe(400);
  });

  it('la venta descuenta de la bodega elegida y la nota de crédito devuelve al mismo costo', async () => {
    const factura = await vendedor.post('/api/ventas').send({
      tipo: 'factura',
      fecha: '2026-12-05',
      terceroId: clienteId,
      bodegaId: sala,
      lineas: [
        { productoId: martilloId, descripcion: 'Martillo', cantidad: 3, unidad: 'UN', precioUnitario: 8000 },
        { productoId: servicioId, descripcion: 'Instalación', cantidad: 1, unidad: 'UN', precioUnitario: 20000 },
      ],
    });
    expect(factura.status).toBe(201);
    expect(factura.body.bodega).toMatchObject({ id: sala });
    expect((await stock(martilloId)).find((f) => f.bodegaId === sala)).toMatchObject({ cantidad: 1 });

    const kardex = (await admin.get(`/api/inventario/kardex/${martilloId}`)).body;
    const venta = kardex.movimientos.at(-1);
    expect(venta).toMatchObject({ tipo: 'venta', cantidad: -3, costo: -18000, documentoVentaId: factura.body.id, saldo: 12 });

    const nc = (cantidad: number, reingresaStock = true) =>
      vendedor.post('/api/ventas').send({
        tipo: 'nota_credito',
        fecha: '2026-12-06',
        terceroId: clienteId,
        referenciaId: factura.body.id,
        motivo: 'Devolución',
        reingresaStock,
        lineas: [{ productoId: martilloId, descripcion: 'Martillo', cantidad, unidad: 'UN', precioUnitario: 8000 }],
      });
    expect((await nc(4)).status).toBe(409);
    expect((await nc(2)).status).toBe(201);
    expect((await stock(martilloId)).find((f) => f.bodegaId === sala)).toMatchObject({ cantidad: 3 });
    // Solo queda 1 por devolver; una rebaja de precio no mueve stock.
    expect((await nc(2)).status).toBe(409);
    expect((await nc(1, false)).status).toBe(201);
    expect((await stock(martilloId)).find((f) => f.bodegaId === sala)).toMatchObject({ cantidad: 3 });

    const final = (await admin.get(`/api/inventario/kardex/${martilloId}?bodegaId=${sala}`)).body;
    expect(final.movimientos.at(-1)).toMatchObject({ tipo: 'devolucion_venta', cantidad: 2, costo: 12000, saldo: 3 });
  });

  it('vende sin stock y corrige el costo cuando llega la mercadería', async () => {
    const taladroId = (await admin.post('/api/productos').send({ codigo: 'TAL-1', nombre: 'Taladro', tipo: 'producto', precioNeto: 30000 })).body.id;
    const entrar = (cantidad: number, costoUnitario: number) =>
      vendedor.post('/api/inventario/movimientos').send({
        tipo: 'entrada',
        fecha: '2026-12-07',
        bodegaId: principal,
        lineas: [{ productoId: taladroId, cantidad, costoUnitario }],
      });
    const vender = (cantidad: number) =>
      vendedor.post('/api/ventas').send({
        tipo: 'boleta',
        fecha: '2026-12-08',
        bodegaId: principal,
        lineas: [{ productoId: taladroId, descripcion: 'Taladro', cantidad, unidad: 'UN', precioUnitario: 30000 }],
      });
    expect((await entrar(2, 10000)).status).toBe(201);
    expect((await vender(5)).status).toBe(201);
    expect((await stock(taladroId))[0]).toMatchObject({ cantidad: -3, costoPromedio: 10000, valor: -30000 });
    expect((await vender(1)).status).toBe(201);

    // Un ajuste manual no puede sacar lo que no hay.
    const salida = await vendedor.post('/api/inventario/movimientos').send({
      tipo: 'salida',
      fecha: '2026-12-08',
      bodegaId: principal,
      nota: 'Merma',
      lineas: [{ productoId: taladroId, cantidad: 1 }],
    });
    expect(salida.status).toBe(409);

    // Llegan 10 a $12.000: cubren las 4 vendidas sin stock, que se habían costeado a $10.000.
    expect((await entrar(10, 12000)).status).toBe(201);
    expect((await stock(taladroId))[0]).toMatchObject({ cantidad: 6, costoPromedio: 12000, valor: 72000 });
    const kardex = (await admin.get(`/api/inventario/kardex/${taladroId}`)).body;
    expect(kardex.movimientos.map((m: { tipo: string; costo: number }) => [m.tipo, m.costo])).toEqual([
      ['entrada', 20000],
      ['venta', -50000],
      ['venta', -10000],
      ['entrada', 120000],
      ['ajuste_costo_venta', -8000],
    ]);
    expect(kardex.movimientos.at(-1)).toMatchObject({ cantidad: 0, saldo: 6, saldoValor: 72000 });
  });

  it('no desactiva una bodega con stock y separa los datos por empresa', async () => {
    const r = await admin.put(`/api/inventario/bodegas/${sala}`).send({ codigo: 'SALA', nombre: 'Sala de ventas', activa: false });
    expect(r.status).toBe(409);
    expect((await otraEmpresa.get('/api/inventario/existencias')).body).toEqual([]);
    expect((await otraEmpresa.get(`/api/inventario/kardex/${martilloId}`)).status).toBe(404);
    const ajena = await otraEmpresa.post('/api/inventario/movimientos').send({
      tipo: 'entrada',
      fecha: '2026-12-04',
      bodegaId: principal,
      lineas: [{ productoId: martilloId, cantidad: 1, costoUnitario: 1 }],
    });
    expect(ajena.status).toBe(400);
  });

  it('exporta las existencias a Excel', async () => {
    const res = await admin.get('/api/inventario/existencias/exportar').buffer(true).parse(comoBuffer);
    expect(res.status).toBe(200);
    const filas = await readSheet(res.body as Buffer);
    expect(filas[0]).toEqual(['Código', 'Producto', 'Unidad', 'Bodega', 'Cantidad', 'Costo promedio', 'Valor']);
    expect(filas.slice(1)).toEqual([
      ['MAR-1', 'Martillo', 'UN', 'Bodega principal', 11, 6000, 66000],
      ['MAR-1', 'Martillo', 'UN', 'Sala de ventas', 3, 6000, 18000],
      ['TAL-1', 'Taladro', 'UN', 'Bodega principal', 6, 12000, 72000],
    ]);
  });
});
