/**
 * Pruebas de maestros (plan de cuentas, clientes y proveedores, productos) contra PostgreSQL.
 * Se ejecutan solo si existe TEST_DATABASE_URL, y BORRAN todos los datos de esa base.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import writeXlsxFile, { type Row } from 'write-excel-file/node';
import { readSheet } from 'read-excel-file/node';
import { comoBuffer, entrarComo, prepararApp } from './ayuda.ts';

const URL_PRUEBAS = process.env.TEST_DATABASE_URL;

async function xlsx(filas: (string | number | null)[][]): Promise<Buffer> {
  const archivo = writeXlsxFile(filas.map((f) => f.map((v) => (v === null ? null : { value: v }))) as Row[]);
  return (await (archivo as unknown as { toBuffer(): Promise<Buffer> }).toBuffer()) as Buffer;
}

describe.skipIf(!URL_PRUEBAS)('Maestros', () => {
  let app: import('express').Express;
  let cerrarDb: () => Promise<void>;
  type Agente = Awaited<ReturnType<typeof entrarComo>>['agente'];
  let contador: Agente;
  let vendedor: Agente;
  let otraEmpresa: Agente;

  beforeAll(async () => {
    ({ app, cerrarDb } = await prepararApp(URL_PRUEBAS!));
    const c = await entrarComo(app, { rut: '76086428-5', email: 'conta@ybh.cl', rol: 'contabilidad' });
    contador = c.agente;
    vendedor = (await entrarComo(app, { rut: '', email: 'ventas@ybh.cl', rol: 'ventas', empresaId: c.empresaId })).agente;
    otraEmpresa = (await entrarComo(app, { rut: '11111111-1', email: 'admin@otra.cl', rol: 'administrador' })).agente;
  });

  afterAll(async () => {
    await cerrarDb?.();
  });

  describe('plan de cuentas', () => {
    it('carga el plan base una sola vez', async () => {
      const res = await contador.post('/api/cuentas/plan-base');
      expect(res.status).toBe(201);
      expect(res.body.find((c: { codigo: string }) => c.codigo === '1.1.01')).toMatchObject({ nombre: 'Caja', tipo: 'activo', imputable: true });
      expect((await contador.post('/api/cuentas/plan-base')).status).toBe(409);
    });

    it('ordena los códigos como números', async () => {
      await contador.post('/api/cuentas').send({ codigo: '1.1.10', nombre: 'Fondos por rendir', tipo: 'activo' });
      const lista = (await contador.get('/api/cuentas')).body as { codigo: string }[];
      const codigos = lista.map((c) => c.codigo);
      expect(codigos.indexOf('1.1.08')).toBeLessThan(codigos.indexOf('1.1.10'));
      expect(codigos.indexOf('1.1.10')).toBeLessThan(codigos.indexOf('1.2'));
    });

    it('revisa un Excel sin guardar y muestra los errores por fila', async () => {
      const archivo = await xlsx([
        ['Plan de cuentas de prueba'],
        ['Cód.', 'Descripción', 'Tipo', 'Imputable'],
        ['1.1.01', 'Caja chica', 'Activo', 'Sí'],
        ['6.1.01', 'Cuenta rara', 'Otro', 'Sí'],
        ['1.1.01', 'Repetida', 'Activo', 'Sí'],
      ]);
      const res = await contador.post('/api/cuentas/importar?modo=guardar').attach('archivo', archivo, 'plan.xlsx');
      expect(res.status).toBe(422);
      expect(res.body.guardado).toBe(false);
      expect(res.body.errores).toEqual([
        { fila: 4, error: expect.stringContaining('Otro') },
        { fila: 5, error: 'El código 1.1.01 ya viene en la fila 3' },
      ]);
      // No se guardó nada, ni siquiera la fila buena.
      const caja = ((await contador.get('/api/cuentas')).body as { codigo: string; nombre: string }[]).find((c) => c.codigo === '1.1.01');
      expect(caja?.nombre).toBe('Caja');
    });

    it('importa un Excel: agrega, actualiza y deja igual lo que no cambia', async () => {
      const archivo = await xlsx([
        ['Código', 'Nombre', 'Tipo', 'Imputable', 'Activa'],
        ['1.1.01', 'Caja', 'activo', 'si', 'si'],
        ['1.1.02', 'Banco Estado', 'Activo', 'Sí', 'Sí'],
        ['4.1.10', 'Gastos de viaje', 'Gasto', '', 'No'],
        ['5.2', 'Otros ingresos no operacionales', 'Ingresos', 'No', null],
      ]);
      const revision = await contador.post('/api/cuentas/importar').attach('archivo', archivo, 'plan.xlsx');
      expect(revision.status).toBe(200);
      expect(revision.body).toMatchObject({ nuevas: 2, actualizadas: 1, sinCambios: 1, guardado: false, errores: [] });

      const res = await contador.post('/api/cuentas/importar?modo=guardar').attach('archivo', archivo, 'plan.xlsx');
      expect(res.status).toBe(200);
      expect(res.body).toMatchObject({ nuevas: 2, actualizadas: 1, guardado: true });
      const lista = (await contador.get('/api/cuentas')).body as { codigo: string; nombre: string; tipo: string; activa: boolean; imputable: boolean }[];
      expect(lista.find((c) => c.codigo === '1.1.02')?.nombre).toBe('Banco Estado');
      expect(lista.find((c) => c.codigo === '4.1.10')).toMatchObject({ tipo: 'perdida', activa: false, imputable: true });
      expect(lista.find((c) => c.codigo === '5.2')).toMatchObject({ tipo: 'ganancia', imputable: false, activa: true });
    });

    it('rechaza un archivo que no es Excel', async () => {
      const res = await contador.post('/api/cuentas/importar').attach('archivo', Buffer.from('codigo;nombre'), 'plan.csv');
      expect(res.status).toBe(400);
      expect(res.body.error).toMatch(/no es un Excel/);
    });

    it('avisa si faltan columnas obligatorias', async () => {
      const res = await contador.post('/api/cuentas/importar').attach('archivo', await xlsx([['Código', 'Nombre'], ['1', 'x']]), 'p.xlsx');
      expect(res.status).toBe(400);
      expect(res.body.error).toMatch(/columnas obligatorias/);
    });

    it('exporta el plan a Excel y se puede volver a importar sin cambios', async () => {
      const descarga = await contador.get('/api/cuentas/exportar').buffer(true).parse(comoBuffer);
      expect(descarga.status).toBe(200);
      expect(descarga.headers['content-type']).toMatch(/spreadsheetml/);
      expect(descarga.headers['content-disposition']).toMatch(/^attachment; filename="?plan-de-cuentas-\d{4}-\d{2}-\d{2}\.xlsx/);
      const filas = await readSheet(descarga.body as Buffer);
      expect(filas[0]).toEqual(['Código', 'Nombre', 'Tipo', 'Imputable', 'Activa']);
      expect(filas).toContainEqual(['1.1.02', 'Banco Estado', 'Activo', 'Sí', 'Sí']);

      const otra = await contador.post('/api/cuentas/importar').attach('archivo', descarga.body as Buffer, 'plan.xlsx');
      expect(otra.body).toMatchObject({ nuevas: 0, actualizadas: 0, errores: [] });
    });

    it('la plantilla trae los encabezados que la importación espera', async () => {
      const descarga = await vendedor.get('/api/cuentas/plantilla').buffer(true).parse(comoBuffer);
      const filas = await readSheet(descarga.body as Buffer);
      expect(filas[0]).toEqual(['Código', 'Nombre', 'Tipo', 'Imputable', 'Activa']);
    });

    it('ventas ve el plan pero no lo cambia', async () => {
      expect((await vendedor.get('/api/cuentas')).status).toBe(200);
      expect((await vendedor.post('/api/cuentas').send({ codigo: '9', nombre: 'x', tipo: 'activo' })).status).toBe(403);
      const archivo = await xlsx([['Código', 'Nombre', 'Tipo'], ['9', 'x', 'Activo']]);
      expect((await vendedor.post('/api/cuentas/importar?modo=guardar').attach('archivo', archivo, 'p.xlsx')).status).toBe(403);
    });

    it('no deja repetir un código ni tocar cuentas de otra empresa', async () => {
      const repetida = await contador.post('/api/cuentas').send({ codigo: '1.1.01', nombre: 'Otra caja', tipo: 'activo' });
      expect(repetida.status).toBe(409);
      const id = ((await contador.get('/api/cuentas')).body as { id: number }[])[0]!.id;
      expect((await otraEmpresa.get('/api/cuentas')).body).toHaveLength(0);
      expect((await otraEmpresa.put(`/api/cuentas/${id}`).send({ codigo: '1', nombre: 'x', tipo: 'activo' })).status).toBe(404);
      expect((await otraEmpresa.delete(`/api/cuentas/${id}`)).status).toBe(404);
      // La otra empresa puede cargar su propio plan base con los mismos códigos.
      expect((await otraEmpresa.post('/api/cuentas/plan-base')).status).toBe(201);
    });
  });

  describe('clientes y proveedores', () => {
    it('crea un cliente con el RUT normalizado y no deja repetirlo', async () => {
      const res = await vendedor
        .post('/api/terceros')
        .send({ rut: '12.345.678-5', razonSocial: 'Juan Pérez', esCliente: true, email: 'Juan@Correo.cl', plazoPagoDias: 30 });
      expect(res.status).toBe(201);
      expect(res.body).toMatchObject({ rut: '12345678-5', email: 'juan@correo.cl', esCliente: true, esProveedor: false });
      expect((await vendedor.post('/api/terceros').send({ rut: '123456785', razonSocial: 'Otro', esCliente: true })).status).toBe(409);
    });

    it('pide RUT válido y que sea cliente o proveedor', async () => {
      expect((await vendedor.post('/api/terceros').send({ rut: '12.345.678-9', razonSocial: 'x', esCliente: true })).body.campo).toBe('rut');
      expect((await vendedor.post('/api/terceros').send({ rut: '11.111.111-1', razonSocial: 'x' })).body.campo).toBe('esCliente');
    });

    it('importa proveedores y suma la marca sin quitar la de cliente', async () => {
      const archivo = await xlsx([
        ['RUT', 'Razón social', 'Giro', 'Plazo de pago (días)'],
        ['12.345.678-5', 'Juan Pérez', 'Servicios', 60],
        ['76.086.428-5', 'YBH Technology SpA', null, null],
        ['1-8', 'RUT malo', null, null],
      ]);
      const malo = await contador.post('/api/terceros/importar?como=proveedor&modo=guardar').attach('archivo', archivo, 't.xlsx');
      expect(malo.status).toBe(422);
      expect(malo.body.errores).toEqual([{ fila: 4, error: 'El RUT no es válido' }]);

      const bueno = await contador
        .post('/api/terceros/importar?como=proveedor&modo=guardar')
        .attach('archivo', await xlsx([
          ['RUT', 'Razón social', 'Giro', 'Plazo de pago (días)'],
          ['12.345.678-5', 'Juan Pérez', 'Servicios', 60],
          ['76.086.428-5', 'YBH Technology SpA', null, null],
        ]), 't.xlsx');
      expect(bueno.body).toMatchObject({ nuevas: 1, actualizadas: 1, guardado: true });

      const proveedores = (await contador.get('/api/terceros?tipo=proveedor')).body as { rut: string; esCliente: boolean; plazoPagoDias: number; email: string | null }[];
      expect(proveedores).toHaveLength(2);
      const juan = proveedores.find((t) => t.rut === '12345678-5');
      // Sigue siendo cliente, el email no se borró porque el Excel no traía esa columna.
      expect(juan).toMatchObject({ esCliente: true, plazoPagoDias: 60, email: 'juan@correo.cl' });
    });

    it('busca por nombre o RUT y exporta a Excel', async () => {
      expect((await vendedor.get('/api/terceros?buscar=pérez')).body).toHaveLength(1);
      expect((await vendedor.get('/api/terceros?buscar=76.086')).body).toHaveLength(1);
      const descarga = await vendedor.get('/api/terceros/exportar?tipo=cliente').buffer(true).parse(comoBuffer);
      const filas = await readSheet(descarga.body as Buffer);
      expect(filas).toHaveLength(2);
      expect(filas[1]?.[0]).toBe('12.345.678-5');
    });

    it('otra empresa no ve ni edita estos registros', async () => {
      const id = ((await vendedor.get('/api/terceros')).body as { id: number }[])[0]!.id;
      expect((await otraEmpresa.get('/api/terceros')).body).toHaveLength(0);
      expect((await otraEmpresa.get(`/api/terceros/${id}`)).status).toBe(404);
      expect((await otraEmpresa.put(`/api/terceros/${id}`).send({ rut: '1-8', razonSocial: 'x', esCliente: true })).status).toBe(400);
      expect((await otraEmpresa.put(`/api/terceros/${id}`).send({ rut: '11.111.111-1', razonSocial: 'x', esCliente: true })).status).toBe(404);
    });
  });

  describe('productos', () => {
    it('importa productos con precios escritos de varias formas', async () => {
      const archivo = await xlsx([
        ['Código', 'Nombre', 'Tipo', 'Unidad', 'Precio neto', 'Exento'],
        ['P-001', 'Resma de papel', 'Producto', 'un', 3990, 'No'],
        ['S-001', 'Asesoría', 'Servicio', 'mes', '$ 150.000', 'Sí'],
        ['P-002', 'Lápiz', null, null, null, null],
        ['P-003', 'Con decimales', 'Producto', 'UN', 10.5, 'No'],
      ]);
      const malo = await vendedor.post('/api/productos/importar?modo=guardar').attach('archivo', archivo, 'p.xlsx');
      expect(malo.status).toBe(422);
      expect(malo.body.errores).toEqual([{ fila: 5, error: expect.stringContaining('pesos enteros') }]);

      const sinMalo = await xlsx([
        ['Código', 'Nombre', 'Tipo', 'Unidad', 'Precio neto', 'Exento'],
        ['P-001', 'Resma de papel', 'Producto', 'un', 3990, 'No'],
        ['S-001', 'Asesoría', 'Servicio', 'mes', '$ 150.000', 'Sí'],
        ['P-002', 'Lápiz', null, null, null, null],
      ]);
      const res = await vendedor.post('/api/productos/importar?modo=guardar').attach('archivo', sinMalo, 'p.xlsx');
      expect(res.body).toMatchObject({ nuevas: 3, guardado: true });
      const lista = (await vendedor.get('/api/productos')).body as { codigo: string; precioNeto: number; unidad: string; exento: boolean; tipo: string }[];
      expect(lista.find((p) => p.codigo === 'S-001')).toMatchObject({ precioNeto: 150000, unidad: 'MES', exento: true, tipo: 'servicio' });
      expect(lista.find((p) => p.codigo === 'P-002')).toMatchObject({ precioNeto: 0, unidad: 'UN', tipo: 'producto' });
    });

    it('al reimportar solo cambia lo que trae el Excel', async () => {
      const archivo = await xlsx([['Código', 'Nombre', 'Precio'], ['P-001', 'Resma de papel carta', 4290]]);
      const res = await vendedor.post('/api/productos/importar?modo=guardar').attach('archivo', archivo, 'p.xlsx');
      expect(res.body).toMatchObject({ nuevas: 0, actualizadas: 1 });
      const p = ((await vendedor.get('/api/productos?buscar=resma')).body as { nombre: string; precioNeto: number; unidad: string }[])[0];
      expect(p).toMatchObject({ nombre: 'Resma de papel carta', precioNeto: 4290, unidad: 'UN' });
    });

    it('crea y edita a mano, y exporta con el precio como número', async () => {
      const nuevo = await vendedor.post('/api/productos').send({ codigo: 'P-010', nombre: 'Archivador', precioNeto: 2500 });
      expect(nuevo.status).toBe(201);
      expect((await vendedor.post('/api/productos').send({ codigo: 'P-010', nombre: 'x' })).status).toBe(409);
      expect((await vendedor.post('/api/productos').send({ codigo: 'P-011', nombre: 'x', precioNeto: 9.9 })).status).toBe(400);
      const editado = await vendedor.put(`/api/productos/${nuevo.body.id}`).send({ codigo: 'P-010', nombre: 'Archivador oficio', precioNeto: 2700 });
      expect(editado.body.precioNeto).toBe(2700);
      expect((await otraEmpresa.put(`/api/productos/${nuevo.body.id}`).send({ codigo: 'P-010', nombre: 'x' })).status).toBe(404);

      const descarga = await vendedor.get('/api/productos/exportar').buffer(true).parse(comoBuffer);
      const filas = await readSheet(descarga.body as Buffer);
      expect(filas).toContainEqual(['P-010', 'Archivador oficio', 'Producto', 'UN', 2700, 'No', 'Sí']);
    });
  });
});
