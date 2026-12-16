/**
 * Pruebas de contabilidad: reglas de asientos y balance (sin base) y libro diario, mayor,
 * balance, importación y centralización contra PostgreSQL. Las de la API se ejecutan solo si
 * existe TEST_DATABASE_URL, y BORRAN todos los datos de esa base.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { readSheet } from 'read-excel-file/node';
import writeXlsxFile from 'write-excel-file/node';
import { comoBuffer, entrarComo, prepararApp } from './ayuda.ts';
import { calcularBalance, limitesPeriodo, nombrePeriodo, problemaDelAsiento } from '../shared/contabilidad.ts';
import { parsearFecha } from '../shared/celdas.ts';

const URL_PRUEBAS = process.env.TEST_DATABASE_URL;

describe('reglas contables', () => {
  it('exige que el asiento cuadre y que cada línea vaya a un solo lado', () => {
    expect(problemaDelAsiento([{ debe: 100, haber: 0 }])).toMatch(/dos líneas/);
    expect(problemaDelAsiento([{ debe: 100, haber: 0 }, { debe: 0, haber: 90 }])).toMatch(/no cuadra/);
    expect(problemaDelAsiento([{ debe: 100, haber: 100 }, { debe: 0, haber: 0 }])).toMatch(/Línea 1/);
    expect(problemaDelAsiento([{ debe: 100, haber: 0 }, { debe: 0, haber: 0 }])).toMatch(/Línea 2: falta el monto/);
    expect(problemaDelAsiento([{ debe: 10.5, haber: 0 }, { debe: 0, haber: 10.5 }])).toMatch(/enteros/);
    expect(problemaDelAsiento([{ debe: 100, haber: 0 }, { debe: 0, haber: 60 }, { debe: 0, haber: 40 }])).toBeNull();
  });

  it('arma el balance de 8 columnas y cuadra con la utilidad', () => {
    const b = calcularBalance([
      { codigo: '1.1.02', nombre: 'Banco', tipo: 'activo', debe: 1000, haber: 300 },
      { codigo: '3.1.01', nombre: 'Capital', tipo: 'patrimonio', debe: 0, haber: 500 },
      { codigo: '5.1.01', nombre: 'Ventas', tipo: 'ganancia', debe: 0, haber: 500 },
      { codigo: '4.1.05', nombre: 'Arriendos', tipo: 'perdida', debe: 300, haber: 0 },
      { codigo: '1.1.01', nombre: 'Caja', tipo: 'activo', debe: 0, haber: 0 },
    ]);
    expect(b.filas.map((f) => f.codigo)).toEqual(['1.1.02', '3.1.01', '4.1.05', '5.1.01']);
    expect(b.resultado).toBe(200);
    expect(b.subtotales).toMatchObject({ debitos: 1300, creditos: 1300, deudor: 1000, acreedor: 1000, activo: 700, pasivo: 500 });
    expect(b.totales).toMatchObject({ activo: 700, pasivo: 700, perdida: 500, ganancia: 500 });

    const perdida = calcularBalance([
      { codigo: '1', nombre: 'Banco', tipo: 'activo', debe: 0, haber: 100 },
      { codigo: '4', nombre: 'Gasto', tipo: 'perdida', debe: 100, haber: 0 },
    ]);
    expect(perdida.resultado).toBe(-100);
    expect(perdida.totales).toMatchObject({ activo: 100, pasivo: 100, perdida: 100, ganancia: 100 });
  });

  it('lee fechas de Excel y nombra los meses', () => {
    expect(parsearFecha('05-01-2026')).toBe('2026-01-05');
    expect(parsearFecha('5/1/2026')).toBe('2026-01-05');
    expect(parsearFecha('2026-02-30')).toBeNull();
    expect(parsearFecha(46027)).toBe('2026-01-05');
    expect(parsearFecha(new Date(Date.UTC(2026, 0, 5)))).toBe('2026-01-05');
    expect(limitesPeriodo('2028-02')).toEqual({ desde: '2028-02-01', hasta: '2028-02-29' });
    expect(nombrePeriodo('2026-12')).toBe('diciembre 2026');
  });
});

describe.skipIf(!URL_PRUEBAS)('Contabilidad en la API', () => {
  let app: import('express').Express;
  let cerrarDb: () => Promise<void>;
  type Agente = Awaited<ReturnType<typeof entrarComo>>['agente'];
  let admin: Agente;
  let contador: Agente;
  let vendedor: Agente;
  let otraEmpresa: Agente;
  let cuenta: Record<string, number>;
  let otraCuentaBanco: number;
  let asientoId: number;

  const asiento = (fecha: string, lineas: [string, number, number][], glosa = 'Asiento de prueba') => ({
    fecha,
    glosa,
    lineas: lineas.map(([codigo, debe, haber]) => ({ cuentaId: cuenta[codigo], debe, haber })),
  });

  const descargar = (agente: Agente, ruta: string) => agente.get(ruta).buffer(true).parse(comoBuffer);

  beforeAll(async () => {
    ({ app, cerrarDb } = await prepararApp(URL_PRUEBAS!));
    const a = await entrarComo(app, { rut: '76111222-8', email: 'admin@conta.cl', rol: 'administrador' });
    admin = a.agente;
    contador = (await entrarComo(app, { rut: '', email: 'conta@conta.cl', rol: 'contabilidad', empresaId: a.empresaId })).agente;
    vendedor = (await entrarComo(app, { rut: '', email: 'ventas@conta.cl', rol: 'ventas', empresaId: a.empresaId })).agente;
    otraEmpresa = (await entrarComo(app, { rut: '76333444-9', email: 'admin@otra-conta.cl', rol: 'administrador' })).agente;
    const plan = (await admin.post('/api/cuentas/plan-base')).body as { id: number; codigo: string }[];
    cuenta = Object.fromEntries(plan.map((c) => [c.codigo, c.id]));
    const otroPlan = (await otraEmpresa.post('/api/cuentas/plan-base')).body as { id: number; codigo: string }[];
    otraCuentaBanco = otroPlan.find((c) => c.codigo === '1.1.02')!.id;
  });

  afterAll(async () => {
    await cerrarDb?.();
  });

  it('guarda asientos que cuadran, con número correlativo por año', async () => {
    expect((await vendedor.get('/api/contabilidad/asientos')).status).toBe(403);

    const res = await contador.post('/api/contabilidad/asientos').send(
      asiento('2026-01-02', [
        ['1.1.02', 5_000_000, 0],
        ['3.1.01', 0, 5_000_000],
      ], 'Aporte de capital'),
    );
    expect(res.status).toBe(201);
    asientoId = res.body.id;
    expect(res.body).toMatchObject({ anio: 2026, numero: 1, origen: 'manual', estado: 'vigente', debe: 5_000_000, haber: 5_000_000 });
    expect(res.body.lineas.map((l: { codigo: string }) => l.codigo)).toEqual(['1.1.02', '3.1.01']);

    const descuadrado = await contador.post('/api/contabilidad/asientos').send(asiento('2026-01-03', [['1.1.02', 100, 0], ['3.1.01', 0, 90]]));
    expect(descuadrado.status).toBe(400);
    expect(descuadrado.body.error).toMatch(/no cuadra/);
    const grupo = await contador.post('/api/contabilidad/asientos').send(asiento('2026-01-03', [['1.1', 100, 0], ['3.1.01', 0, 100]]));
    expect(grupo.status).toBe(400);
    expect(grupo.body.error).toMatch(/de grupo/);
    const ajena = await contador
      .post('/api/contabilidad/asientos')
      .send({ fecha: '2026-01-03', glosa: 'x', lineas: [{ cuentaId: otraCuentaBanco, debe: 100 }, { cuentaId: cuenta['3.1.01'], haber: 100 }] });
    expect(ajena.status).toBe(400);

    const arriendo = await contador.post('/api/contabilidad/asientos').send(
      asiento('2026-01-05', [
        ['4.1.05', 400_000, 0],
        ['1.1.02', 0, 400_000],
      ], 'Arriendo de enero'),
    );
    expect(arriendo.body.numero).toBe(2);
    const otroAnio = await contador.post('/api/contabilidad/asientos').send(asiento('2027-01-02', [['4.1.05', 1, 0], ['1.1.02', 0, 1]]));
    expect(otroAnio.body).toMatchObject({ anio: 2027, numero: 1 });

    expect((await otraEmpresa.get(`/api/contabilidad/asientos/${asientoId}`)).status).toBe(404);
  });

  it('edita un asiento sin cambiarlo de año, y lo anula conservando el número', async () => {
    const editado = await contador.put(`/api/contabilidad/asientos/${asientoId}`).send(
      asiento('2026-01-03', [
        ['1.1.02', 4_000_000, 0],
        ['1.1.01', 1_000_000, 0],
        ['3.1.01', 0, 5_000_000],
      ], 'Aporte de capital en banco y caja'),
    );
    expect(editado.status).toBe(200);
    expect(editado.body).toMatchObject({ numero: 1, fecha: '2026-01-03', glosa: 'Aporte de capital en banco y caja' });
    expect(editado.body.lineas).toHaveLength(3);
    const otroAnio = await contador.put(`/api/contabilidad/asientos/${asientoId}`).send(asiento('2025-12-31', [['1.1.02', 1, 0], ['3.1.01', 0, 1]]));
    expect(otroAnio.status).toBe(400);
    expect(otroAnio.body.error).toMatch(/año 2026/);

    const error = await contador.post('/api/contabilidad/asientos').send(asiento('2026-01-06', [['4.1.07', 999, 0], ['1.1.02', 0, 999]], 'Error'));
    expect((await contador.post(`/api/contabilidad/asientos/${error.body.id}/anular`).send({ motivo: '' })).status).toBe(400);
    const anulado = await contador.post(`/api/contabilidad/asientos/${error.body.id}/anular`).send({ motivo: 'Duplicado' });
    expect(anulado.body).toMatchObject({ estado: 'anulado', numero: 3, motivoAnulacion: 'Duplicado' });
    expect((await contador.put(`/api/contabilidad/asientos/${error.body.id}`).send(asiento('2026-01-06', [['4.1.07', 1, 0], ['1.1.02', 0, 1]]))).status).toBe(409);

    const vigentes = (await contador.get('/api/contabilidad/asientos?desde=2026-01-01&hasta=2026-12-31')).body as { numero: number; total: number }[];
    expect(vigentes.map((a) => [a.numero, a.total])).toEqual([
      [2, 400_000],
      [1, 5_000_000],
    ]);
    const todos = (await contador.get('/api/contabilidad/asientos?desde=2026-01-01&hasta=2026-12-31&anulados=1')).body as unknown[];
    expect(todos).toHaveLength(3);
  });

  it('no deja borrar ni volver de grupo una cuenta con movimientos', async () => {
    const borrar = await admin.delete(`/api/cuentas/${cuenta['1.1.01']}`);
    expect(borrar.status).toBe(409);
    expect(borrar.body.error).toMatch(/Desactívala/);
    const grupo = await admin.put(`/api/cuentas/${cuenta['1.1.01']}`).send({ codigo: '1.1.01', nombre: 'Caja', tipo: 'activo', imputable: false, activa: true });
    expect(grupo.status).toBe(409);
  });

  it('muestra el mayor con saldo anterior y saldo acumulado', async () => {
    const res = await contador.get(`/api/contabilidad/mayor?cuentaId=${cuenta['1.1.02']}&desde=2026-01-04&hasta=2026-12-31`);
    expect(res.status).toBe(200);
    expect(res.body.saldoAnterior).toBe(4_000_000);
    expect(res.body.movimientos).toEqual([expect.objectContaining({ numero: 2, debe: 0, haber: 400_000, saldo: 3_600_000 })]);
    expect(res.body.saldoFinal).toBe(3_600_000);
    // Una cuenta de resultado parte de cero cada año.
    const arriendos = (await contador.get(`/api/contabilidad/mayor?cuentaId=${cuenta['4.1.05']}&desde=2027-01-01&hasta=2027-12-31`)).body;
    expect(arriendos).toMatchObject({ saldoAnterior: 0, saldoFinal: 1 });

    const archivo = await descargar(contador, `/api/contabilidad/mayor/exportar?cuentaId=${cuenta['1.1.02']}&desde=2026-01-01&hasta=2026-12-31`);
    expect(archivo.status).toBe(200);
    const filas = await readSheet(archivo.body as Buffer);
    expect(filas[1]).toEqual([expect.anything(), null, 'Saldo anterior', null, null, null, 0]);
    expect(filas.at(-1)?.slice(-3)).toEqual([4_000_000, 400_000, 3_600_000]);
  });

  it('arma el balance de 8 columnas y lo exporta a Excel', async () => {
    const res = await contador.get('/api/contabilidad/balance?desde=2026-01-01&hasta=2026-12-31');
    expect(res.status).toBe(200);
    expect(res.body.resultado).toBe(-400_000);
    const t = res.body.totales;
    expect(t.debitos).toBe(t.creditos);
    expect(t.deudor).toBe(t.acreedor);
    expect(t.activo).toBe(t.pasivo);
    expect(t.perdida).toBe(t.ganancia);
    expect(t).toMatchObject({ activo: 5_000_000, pasivo: 5_000_000 });

    const archivo = await descargar(contador, '/api/contabilidad/balance/exportar?desde=2026-01-01&hasta=2026-12-31');
    const filas = await readSheet(archivo.body as Buffer);
    expect(filas[0]).toEqual(['Código', 'Cuenta', 'Débitos', 'Créditos', 'Deudor', 'Acreedor', 'Activo', 'Pasivo', 'Pérdida', 'Ganancia']);
    expect(filas.at(-2)?.[1]).toBe('Pérdida del ejercicio');
    expect(filas.at(-1)?.[1]).toBe('Totales');
  });

  it('importa asientos desde Excel: revisa primero y guarda todo o nada', async () => {
    const plantilla = await descargar(contador, '/api/contabilidad/asientos/plantilla');
    const revisar = await contador.post('/api/contabilidad/asientos/importar?modo=revisar').attach('archivo', plantilla.body as Buffer, 'asientos.xlsx');
    expect(revisar.status).toBe(200);
    expect(revisar.body).toMatchObject({ asientos: 2, filas: 4, total: 5_400_000, errores: [], guardado: false });

    const malo = (await writeXlsxFile(
      [
        ['Asiento', 'Fecha', 'Glosa', 'Cuenta', 'Debe', 'Haber'],
        ['A', '10-02-2026', 'Compra de útiles', '4.1.07', 1000, ''],
        ['A', '', '', '1.1.02', '', 900],
        ['B', '11-02-2026', 'Cuenta que no existe', '9.9.99', 500, ''],
        ['B', '', '', '1.1.02', '', 500],
        ['C', '12-02-2026', 'Bien', '4.1.07', 700, ''],
        ['C', '', '', '1.1.02', '', 700],
      ].map((f) => f.map((value) => ({ value }))),
    ).toBuffer()) as Buffer;
    const conErrores = await contador.post('/api/contabilidad/asientos/importar?modo=guardar').attach('archivo', malo, 'malo.xlsx');
    expect(conErrores.status).toBe(422);
    expect(conErrores.body.errores).toEqual([
      { fila: 2, error: expect.stringMatching(/Asiento A: El asiento no cuadra/) },
      { fila: 4, error: 'La cuenta 9.9.99 no está en el plan de cuentas' },
    ]);

    const guardar = await contador.post('/api/contabilidad/asientos/importar?modo=guardar').attach('archivo', plantilla.body as Buffer, 'asientos.xlsx');
    expect(guardar.status).toBe(200);
    expect(guardar.body).toMatchObject({ guardado: true, numeros: { desde: 4, hasta: 5 } });
    const lista = (await contador.get('/api/contabilidad/asientos?origen=excel&desde=2026-01-01&hasta=2026-12-31')).body;
    expect(lista).toHaveLength(2);

    // El libro diario exportado tiene las columnas de la plantilla, así se puede volver a subir.
    const diario = await descargar(contador, '/api/contabilidad/asientos/exportar?desde=2026-01-01&hasta=2026-01-31');
    const filas = await readSheet(diario.body as Buffer);
    expect(filas[0]).toEqual(['Asiento', 'Fecha', 'Glosa', 'Cuenta', 'Nombre cuenta', 'Detalle', 'Debe', 'Haber']);
    expect(filas.at(-1)?.slice(-2)).toEqual([10_800_000, 10_800_000]);
  });

  it('centraliza ventas, cobros, compras, pagos y costo de ventas de un mes', async () => {
    const config = (await contador.get('/api/contabilidad/configuracion')).body;
    expect(config).toMatchObject({ guardada: false, cuentas: { clientes: cuenta['1.1.03'], caja: cuenta['1.1.01'] } });
    const malConfig = await contador.put('/api/contabilidad/configuracion').send({ ...config.cuentas, ventas: cuenta['5'] });
    expect(malConfig.status).toBe(400);

    const clienteId = (await admin.post('/api/terceros').send({ rut: '11111111-1', razonSocial: 'Cliente Uno', esCliente: true })).body.id;
    const proveedorId = (await admin.post('/api/terceros').send({ rut: '77555666-8', razonSocial: 'Proveedora', esProveedor: true })).body.id;
    const productoId = (await admin.post('/api/productos').send({ codigo: 'P-1', nombre: 'Producto', tipo: 'producto', precioNeto: 10000 })).body.id;
    const servicioId = (await admin.post('/api/productos').send({ codigo: 'S-1', nombre: 'Flete', tipo: 'servicio', precioNeto: 1 })).body.id;
    const bodegas = (await admin.get('/api/inventario/bodegas')).body as { id: number }[];
    await admin.post('/api/inventario/movimientos').send({
      tipo: 'entrada',
      fecha: '2026-11-30',
      bodegaId: bodegas[0]!.id,
      lineas: [{ productoId, cantidad: 10, costoUnitario: 6000 }],
    });
    const venta = await vendedor.post('/api/ventas').send({
      tipo: 'factura',
      fecha: '2026-12-03',
      terceroId: clienteId,
      lineas: [{ productoId, codigo: 'P-1', descripcion: 'Producto', cantidad: 2, unidad: 'UN', precioUnitario: 10000 }],
    });
    expect(venta.status).toBe(201);
    const boleta = await vendedor.post('/api/ventas').send({
      tipo: 'boleta',
      fecha: '2026-12-04',
      terceroId: clienteId,
      lineas: [{ productoId: servicioId, codigo: 'S-1', descripcion: 'Flete', cantidad: 1, unidad: 'UN', precioUnitario: 5000 }],
    });
    expect(boleta.status).toBe(201);

    // Cobros: la boleta no lleva; la factura no acepta más que su saldo; vendedor cobra pero no borra.
    expect((await vendedor.post(`/api/ventas/${boleta.body.id}/cobros`).send({ fecha: '2026-12-04', monto: 100, medio: 'efectivo' })).status).toBe(400);
    expect((await vendedor.post(`/api/ventas/${venta.body.id}/cobros`).send({ fecha: '2026-12-08', monto: 23801, medio: 'efectivo' })).status).toBe(409);
    const cobro1 = await vendedor.post(`/api/ventas/${venta.body.id}/cobros`).send({ fecha: '2026-12-08', monto: 10000, medio: 'transferencia', referencia: 'TR-1' });
    expect(cobro1.status).toBe(201);
    expect(cobro1.body).toMatchObject({ totalCobrado: 10000, porCobrar: 13800 });
    const cobro2 = await vendedor.post(`/api/ventas/${venta.body.id}/cobros`).send({ fecha: '2026-12-09', monto: 4000, medio: 'efectivo' });
    expect(cobro2.body.porCobrar).toBe(9800);
    const cobroMalo = cobro2.body.cobros.find((c: { monto: number }) => c.monto === 4000).id;
    expect((await vendedor.delete(`/api/ventas/${venta.body.id}/cobros/${cobroMalo}`)).status).toBe(403);
    const sinMalo = await contador.delete(`/api/ventas/${venta.body.id}/cobros/${cobroMalo}`);
    expect(sinMalo.body.porCobrar).toBe(13800);
    await vendedor.post(`/api/ventas/${venta.body.id}/cobros`).send({ fecha: '2026-12-09', monto: 3800, medio: 'efectivo' });
    const lista = (await vendedor.get('/api/ventas?tipo=factura')).body as { id: number; saldo: number }[];
    expect(lista.find((d) => d.id === venta.body.id)!.saldo).toBe(10000);

    const compra = await contador.post('/api/compras').send({
      tipo: 'factura',
      folio: 88,
      fecha: '2026-12-05',
      terceroId: proveedorId,
      lineas: [
        { productoId, descripcion: 'Producto', cantidad: 5, unidad: 'UN', precioUnitario: 7000 },
        { productoId: servicioId, descripcion: 'Flete', cantidad: 1, unidad: 'UN', precioUnitario: 5000 },
      ],
    });
    expect(compra.status).toBe(201);
    await contador.post(`/api/compras/${compra.body.id}/pagos`).send({ fecha: '2026-12-10', monto: 20000, medio: 'transferencia' });
    await contador.post(`/api/compras/${compra.body.id}/pagos`).send({ fecha: '2026-12-11', monto: 1000, medio: 'efectivo' });

    const res = await contador.post('/api/contabilidad/centralizar').send({ periodo: '2026-12' });
    expect(res.status).toBe(200);
    expect(res.body.resultados.map((r: { tipo: string; accion: string; total: number }) => [r.tipo, r.accion, r.total])).toEqual([
      ['ventas', 'creado', 29750],
      ['cobros', 'creado', 19750],
      ['compras', 'creado', 47600],
      ['pagos', 'creado', 21000],
      ['costo_ventas', 'creado', 12000],
      ['remuneraciones', 'sin_movimientos', 0],
    ]);

    const lineasDe = async (tipo: string) => {
      const id = res.body.resultados.find((r: { tipo: string }) => r.tipo === tipo).asientoId;
      const a = (await contador.get(`/api/contabilidad/asientos/${id}`)).body;
      expect(a).toMatchObject({ origen: 'centralizacion', fecha: '2026-12-31' });
      return (a.lineas as { codigo: string; debe: number; haber: number }[]).map((l) => [l.codigo, l.debe, l.haber]);
    };
    expect(await lineasDe('ventas')).toEqual([
      ['1.1.03', 29750, 0],
      ['5.1.01', 0, 25000],
      ['2.1.02', 0, 4750],
    ]);
    expect(await lineasDe('cobros')).toEqual(
      expect.arrayContaining([
        ['1.1.02', 10000, 0],
        ['1.1.03', 0, 10000],
        ['1.1.01', 3800, 0],
        ['1.1.03', 0, 3800],
        ['1.1.01', 5950, 0],
        ['1.1.03', 0, 5950],
      ]),
    );
    expect(await lineasDe('compras')).toEqual([
      ['1.1.05', 35000, 0],
      ['4.1.07', 5000, 0],
      ['1.1.06', 7600, 0],
      ['2.1.01', 0, 47600],
    ]);
    expect(await lineasDe('pagos')).toEqual(
      expect.arrayContaining([
        ['2.1.01', 20000, 0],
        ['1.1.02', 0, 20000],
        ['2.1.01', 1000, 0],
        ['1.1.01', 0, 1000],
      ]),
    );
    expect(await lineasDe('costo_ventas')).toEqual([
      ['4.1.01', 12000, 0],
      ['1.1.05', 0, 12000],
    ]);

    // Sin cambios en los documentos, centralizar de nuevo no toca nada.
    const otraVez = await contador.post('/api/contabilidad/centralizar').send({ periodo: '2026-12' });
    expect(otraVez.body.resultados.map((r: { accion: string }) => r.accion)).toEqual(['sin_cambios', 'sin_cambios', 'sin_cambios', 'sin_cambios', 'sin_cambios', 'sin_movimientos']);

    // Una compra nueva deja el mes desactualizado; al centralizar se reemplaza con el mismo número.
    await contador.post('/api/compras').send({
      tipo: 'factura',
      folio: 89,
      fecha: '2026-12-20',
      terceroId: proveedorId,
      lineas: [{ productoId: servicioId, descripcion: 'Flete', cantidad: 1, unidad: 'UN', precioUnitario: 10000 }],
    });
    const estado = (await contador.get('/api/contabilidad/centralizacion?anio=2026')).body;
    const diciembre = estado.meses.find((m: { periodo: string }) => m.periodo === '2026-12');
    expect(diciembre.tipos.compras).toMatchObject({ total: 47600, totalActual: 59500, desactualizado: true });
    expect(diciembre.tipos.ventas.desactualizado).toBe(false);
    const numeroCompras = res.body.resultados.find((r: { tipo: string }) => r.tipo === 'compras').numero;
    const actualizado = await contador.post('/api/contabilidad/centralizar').send({ periodo: '2026-12', tipos: ['compras'] });
    expect(actualizado.body.resultados).toEqual([expect.objectContaining({ tipo: 'compras', accion: 'actualizado', numero: numeroCompras, total: 59500 })]);

    // Los asientos de centralización no se editan a mano.
    const editar = await contador.put(`/api/contabilidad/asientos/${actualizado.body.resultados[0].asientoId}`).send(asiento('2026-12-31', [['1.1.02', 1, 0], ['3.1.01', 0, 1]]));
    expect(editar.status).toBe(409);

    // El balance sigue cuadrando con todo junto.
    const t = (await contador.get('/api/contabilidad/balance?desde=2026-01-01&hasta=2026-12-31')).body.totales;
    expect(t.activo).toBe(t.pasivo);
    expect(t.perdida).toBe(t.ganancia);
    // Mercaderías: entra la compra (35.000) y sale el costo de lo vendido (12.000). La entrada por
    // ajuste de noviembre no se centraliza; los ajustes se contabilizan con un asiento manual.
    const mercaderias = (await contador.get(`/api/contabilidad/mayor?cuentaId=${cuenta['1.1.05']}&desde=2026-12-01&hasta=2026-12-31`)).body;
    expect(mercaderias.saldoFinal).toBe(23000);
  });

  it('pide las cuentas que faltan antes de centralizar', async () => {
    const config = (await otraEmpresa.get('/api/contabilidad/configuracion')).body.cuentas;
    const guardar = await otraEmpresa.put('/api/contabilidad/configuracion').send({ ...config, ivaDebito: null });
    expect(guardar.status).toBe(200);
    expect(guardar.body.guardada).toBe(true);
    const res = await otraEmpresa.post('/api/contabilidad/centralizar').send({ periodo: '2026-12', tipos: ['ventas'] });
    expect(res.status).toBe(400);
    expect(res.body.error).toMatch(/IVA débito fiscal/);
    // Sin documentos, los demás tipos no generan asiento.
    const vacio = await otraEmpresa.post('/api/contabilidad/centralizar').send({ periodo: '2026-12', tipos: ['compras', 'pagos'] });
    expect(vacio.body.resultados.map((r: { accion: string }) => r.accion)).toEqual(['sin_movimientos', 'sin_movimientos']);
  });
});
