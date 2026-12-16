/**
 * Pruebas de recursos humanos: reglas de vacaciones y contratos (sin base), y fichas, Excel,
 * documentos, contratos en PDF, vacaciones y portal del trabajador contra PostgreSQL. Las de la
 * API se ejecutan solo si existe TEST_DATABASE_URL, y BORRAN todos los datos de esa base.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import request from 'supertest';
import writeXlsxFile, { type Row } from 'write-excel-file/node';
import { readSheet } from 'read-excel-file/node';
import { comoBuffer, entrarComo, prepararApp } from './ayuda.ts';
import {
  afpDesdeTexto,
  aniosSinFeriados,
  contratoSchema,
  diasDevengados,
  diasHabilesVacaciones,
  jornadaMaxima,
  mesesCompletos,
  sumarAnios,
} from '../shared/rrhh.ts';

const URL_PRUEBAS = process.env.TEST_DATABASE_URL;

describe('reglas de recursos humanos', () => {
  it('cuenta días hábiles de vacaciones sin sábados, domingos ni feriados', () => {
    // 21 al 31 de diciembre de 2026: el 25 es feriado.
    expect(diasHabilesVacaciones('2026-12-21', '2026-12-31')).toBe(8);
    // Un sábado solo no tiene días hábiles.
    expect(diasHabilesVacaciones('2026-12-19', '2026-12-19')).toBe(0);
    // Semana de Fiestas Patrias 2027: el 17 es feriado.
    expect(diasHabilesVacaciones('2027-09-13', '2027-09-17')).toBe(4);
    expect(aniosSinFeriados('2027-12-20', '2028-01-10')).toEqual([2028]);
  });

  it('devenga 1,25 días por mes completo', () => {
    expect(mesesCompletos('2026-01-15', '2026-02-13')).toBe(0);
    expect(mesesCompletos('2026-01-15', '2026-02-14')).toBe(1);
    expect(mesesCompletos('2025-01-01', '2026-01-01')).toBe(12);
    expect(diasDevengados('2025-01-01', '2026-01-01')).toBe(15);
    expect(sumarAnios('2024-02-29', 1)).toBe('2025-02-28');
  });

  it('aplica la jornada máxima de la ley de 40 horas según la fecha', () => {
    expect(jornadaMaxima('2026-04-25')).toBe(44);
    expect(jornadaMaxima('2026-04-26')).toBe(42);
    expect(jornadaMaxima('2028-04-26')).toBe(40);
    const base = {
      tipo: 'indefinido',
      fechaInicio: '2026-12-01',
      cargo: 'Vendedor',
      funciones: 'Atención de clientes',
      lugarTrabajo: 'Sala de ventas',
      distribucionJornada: 'Lunes a viernes de 9 a 18',
      sueldoBase: 600000,
    };
    expect(contratoSchema.safeParse({ ...base, jornadaHoras: 42 }).success).toBe(true);
    expect(contratoSchema.safeParse({ ...base, jornadaHoras: 44 }).success).toBe(false);
    expect(contratoSchema.safeParse({ ...base, jornadaHoras: 42, tipo: 'plazo_fijo' }).success).toBe(false);
    expect(
      contratoSchema.safeParse({ ...base, jornadaHoras: 42, tipo: 'plazo_fijo', fechaTermino: '2029-12-01' }).success,
    ).toBe(false);
  });

  it('reconoce las AFP escritas de distintas formas', () => {
    expect(afpDesdeTexto('AFP Pro Vida')).toBe('provida');
    expect(afpDesdeTexto('Hábitat')).toBe('habitat');
    expect(afpDesdeTexto('')).toBeNull();
    expect(afpDesdeTexto('Inventada')).toBeUndefined();
  });
});

async function xlsx(filas: (string | number | null)[][]): Promise<Buffer> {
  const archivo = writeXlsxFile(filas.map((f) => f.map((v) => (v === null ? null : { value: v }))) as Row[]);
  return (await (archivo as unknown as { toBuffer(): Promise<Buffer> }).toBuffer()) as Buffer;
}

describe.skipIf(!URL_PRUEBAS)('Recursos humanos', () => {
  let app: import('express').Express;
  let cerrarDb: () => Promise<void>;
  type Agente = Awaited<ReturnType<typeof entrarComo>>['agente'];
  let rrhh: Agente;
  let vendedor: Agente;
  let admin: Agente;
  let otraEmpresa: Agente;
  let trabajadora: ReturnType<typeof request.agent>;
  let idTrabajadora = 0;
  let idContrato = 0;
  let idDocPrivado = 0;
  let idDocVisible = 0;
  const pdf = Buffer.from('%PDF-1.4\n% documento de prueba\n%%EOF\n');

  const ficha = {
    rut: '15.000.111-0',
    nombres: 'Camila Andrea',
    apellidoPaterno: 'Rojas',
    apellidoMaterno: 'Soto',
    fechaNacimiento: '1992-05-10',
    sexo: 'F',
    direccion: 'Los Olmos 123',
    comuna: 'Maipú',
    ciudad: 'Santiago',
    email: 'Camila@Correo.cl',
    cargo: 'Asistente administrativa',
    fechaIngreso: '2024-01-01',
    afp: 'modelo',
    salud: 'isapre',
    isapre: 'Colmena',
    banco: 'Banco de Chile',
    tipoCuentaBanco: 'corriente',
    numeroCuentaBanco: '001-23456-07',
  };

  beforeAll(async () => {
    ({ app, cerrarDb } = await prepararApp(URL_PRUEBAS!));
    const a = await entrarComo(app, { rut: '76543210-3', email: 'admin@rrhh.cl', rol: 'administrador' });
    admin = a.agente;
    rrhh = (await entrarComo(app, { rut: '', email: 'personas@rrhh.cl', rol: 'rrhh', empresaId: a.empresaId })).agente;
    vendedor = (await entrarComo(app, { rut: '', email: 'ventas@rrhh.cl', rol: 'ventas', empresaId: a.empresaId })).agente;
    otraEmpresa = (await entrarComo(app, { rut: '11111111-1', email: 'admin@otra.cl', rol: 'administrador' })).agente;
  });

  afterAll(async () => {
    await cerrarDb?.();
  });

  it('crea la ficha y no repite el RUT', async () => {
    const res = await rrhh.post('/api/rrhh/trabajadores').send(ficha);
    expect(res.status).toBe(201);
    idTrabajadora = res.body.id;
    const otra = await rrhh.post('/api/rrhh/trabajadores').send({ ...ficha, rut: '15000111-0' });
    expect(otra.status).toBe(409);
    expect(otra.body.campo).toBe('rut');

    const leida = await rrhh.get(`/api/rrhh/trabajadores/${idTrabajadora}`);
    expect(leida.body).toMatchObject({ rut: '15000111-0', email: 'camila@correo.cl', estado: 'activo', nacionalidad: 'Chilena' });
    expect(leida.body.vacaciones.devengados).toBeGreaterThan(30);

    const sinIsapre = await rrhh.post('/api/rrhh/trabajadores').send({ ...ficha, rut: '16000222-0', isapre: '' });
    expect(sinIsapre.status).toBe(400);
    expect(sinIsapre.body.campo).toBe('isapre');
  });

  it('solo administración y RR.HH. entran a recursos humanos', async () => {
    expect((await vendedor.get('/api/rrhh/trabajadores')).status).toBe(403);
    expect((await admin.get('/api/rrhh/trabajadores')).body).toHaveLength(1);
    expect((await otraEmpresa.get('/api/rrhh/trabajadores')).body).toHaveLength(0);
    expect((await otraEmpresa.get(`/api/rrhh/trabajadores/${idTrabajadora}`)).status).toBe(404);
    // RR.HH. no ve ventas ni contabilidad, pero sí lo común.
    expect((await rrhh.get('/api/empresa')).status).toBe(200);
    expect((await rrhh.get('/api/contabilidad/asientos')).status).toBe(403);
  });

  it('importa fichas desde Excel por RUT, revisando antes de guardar', async () => {
    const archivo = await xlsx([
      ['RUT', 'Nombres', 'Apellido paterno', 'Fecha de ingreso', 'AFP', 'Salud', 'Cargo'],
      ['16.000.222-0', 'Pedro', 'Muñoz', '01-06-2025', 'AFP Capital', 'Fonasa', 'Bodeguero'],
      ['15.000.111-0', 'Camila Andrea', 'Rojas', '01-01-2024', 'Modelo', 'Isapre', 'Jefa de administración'],
    ]);
    const revision = await rrhh.post('/api/rrhh/trabajadores/importar').attach('archivo', archivo, 'trabajadores.xlsx');
    expect(revision.status).toBe(200);
    // Camila no trae la columna Isapre: la conserva, y la validación la pide igual. Se informa el error.
    expect(revision.body.errores).toHaveLength(1);

    const corregido = await xlsx([
      ['RUT', 'Nombres', 'Apellido paterno', 'Fecha de ingreso', 'AFP', 'Salud', 'Isapre', 'Cargo'],
      ['16.000.222-0', 'Pedro', 'Muñoz', '01-06-2025', 'AFP Capital', 'Fonasa', '', 'Bodeguero'],
      ['15.000.111-0', 'Camila Andrea', 'Rojas', '01-01-2024', 'Modelo', 'Isapre', 'Colmena', 'Jefa de administración'],
      ['17.000.333-0', 'Luis', 'Pérez', '2025-13-01', '', '', '', ''],
    ]);
    const conError = await rrhh.post('/api/rrhh/trabajadores/importar?modo=guardar').attach('archivo', corregido, 't.xlsx');
    expect(conError.status).toBe(422);
    expect(conError.body.errores[0]).toMatchObject({ fila: 4 });

    const bueno = await xlsx([
      ['RUT', 'Nombres', 'Apellido paterno', 'Fecha de ingreso', 'AFP', 'Salud', 'Isapre', 'Cargo'],
      ['16.000.222-0', 'Pedro', 'Muñoz', '01-06-2025', 'AFP Capital', 'Fonasa', '', 'Bodeguero'],
      ['15.000.111-0', 'Camila Andrea', 'Rojas', '01-01-2024', 'Modelo', 'Isapre', 'Colmena', 'Jefa de administración'],
    ]);
    const res = await rrhh.post('/api/rrhh/trabajadores/importar?modo=guardar').attach('archivo', bueno, 't.xlsx');
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ nuevas: 1, actualizadas: 1, guardado: true });
    const camila = await rrhh.get(`/api/rrhh/trabajadores/${idTrabajadora}`);
    // Lo que el Excel no trae (apellido materno, banco) se conserva.
    expect(camila.body).toMatchObject({ cargo: 'Jefa de administración', apellidoMaterno: 'Soto', banco: 'Banco de Chile' });

    const exportado = await rrhh.get('/api/rrhh/trabajadores/exportar').buffer(true).parse(comoBuffer);
    const filas = await readSheet(exportado.body as Buffer);
    expect(filas).toHaveLength(3);
    expect(filas[1]?.[0]).toBe('16.000.222-0');
  });

  it('guarda documentos del trabajador aparte de los documentos generales', async () => {
    const visible = await rrhh
      .post(`/api/rrhh/trabajadores/${idTrabajadora}/documentos`)
      .field('categoria', 'certificado')
      .attach('archivo', pdf, { filename: 'certificado-antigüedad.pdf', contentType: 'application/pdf' });
    expect(visible.status).toBe(201);
    idDocVisible = visible.body.id;
    const privado = await rrhh
      .post(`/api/rrhh/trabajadores/${idTrabajadora}/documentos`)
      .field('categoria', 'otro')
      .field('visibleTrabajador', 'false')
      .attach('archivo', pdf, { filename: 'evaluacion.pdf', contentType: 'application/pdf' });
    idDocPrivado = privado.body.id;

    const lista = await rrhh.get(`/api/rrhh/trabajadores/${idTrabajadora}/documentos`);
    expect(lista.body.map((d: { nombre: string; visibleTrabajador: boolean; categoria: string }) => [d.nombre, d.visibleTrabajador, d.categoria])).toEqual([
      ['evaluacion.pdf', false, 'otro'],
      ['certificado-antigüedad.pdf', true, 'certificado'],
    ]);

    // No aparecen en Documentos, ni se pueden bajar ni borrar desde ahí.
    expect((await admin.get('/api/documentos')).body).toHaveLength(0);
    expect((await admin.get(`/api/documentos/${idDocVisible}/descargar`)).status).toBe(404);
    expect((await admin.delete(`/api/documentos/${idDocVisible}`)).status).toBe(404);
    const colado = await admin
      .post('/api/documentos')
      .field('categoria', 'contrato')
      .field('entidad', 'trabajador')
      .field('entidadId', String(idTrabajadora))
      .attach('archivo', pdf, { filename: 'x.pdf', contentType: 'application/pdf' });
    expect(colado.status).toBe(400);

    const bajada = await rrhh
      .get(`/api/rrhh/trabajadores/${idTrabajadora}/documentos/${idDocVisible}`)
      .buffer(true)
      .parse(comoBuffer);
    expect(bajada.status).toBe(200);
    expect((bajada.body as Buffer).subarray(0, 4).toString()).toBe('%PDF');
  });

  it('arma el contrato en PDF, lo deja vigente y guarda la versión firmada', async () => {
    const contrato = {
      tipo: 'indefinido',
      fechaInicio: '2024-01-01',
      cargo: 'Jefa de administración',
      funciones: 'Administración general, pagos a proveedores y apoyo contable.',
      lugarTrabajo: 'Av. Providencia 1234, Providencia',
      jornadaHoras: 44,
      distribucionJornada: 'Lunes a viernes de 8:30 a 18:00, con una hora de colación',
      sueldoBase: 950000,
      gratificacion: 'art50',
      colacion: 40000,
      movilizacion: 30000,
    };
    const antes = await rrhh.post(`/api/rrhh/trabajadores/${idTrabajadora}/contratos`).send({ ...contrato, fechaInicio: '2023-12-01' });
    expect(antes.status).toBe(400);
    const res = await rrhh.post(`/api/rrhh/trabajadores/${idTrabajadora}/contratos`).send(contrato);
    expect(res.status).toBe(201);
    idContrato = res.body.id;

    const archivo = await rrhh.get(`/api/rrhh/contratos/${idContrato}/pdf`).buffer(true).parse(comoBuffer);
    expect(archivo.status).toBe(200);
    expect(archivo.headers['content-type']).toBe('application/pdf');
    expect((archivo.body as Buffer).subarray(0, 4).toString()).toBe('%PDF');

    expect((await rrhh.put(`/api/rrhh/contratos/${idContrato}`).send({ ...contrato, sueldoBase: 980000 })).status).toBe(200);
    expect((await rrhh.post(`/api/rrhh/contratos/${idContrato}/vigente`)).status).toBe(200);
    expect((await rrhh.put(`/api/rrhh/contratos/${idContrato}`).send(contrato)).status).toBe(409);
    expect((await rrhh.delete(`/api/rrhh/contratos/${idContrato}`)).status).toBe(409);

    const firmado = await rrhh
      .post(`/api/rrhh/contratos/${idContrato}/firmado`)
      .attach('archivo', pdf, { filename: 'contrato-firmado.pdf', contentType: 'application/pdf' });
    expect(firmado.status).toBe(201);
    const lista = await rrhh.get(`/api/rrhh/trabajadores/${idTrabajadora}/contratos`);
    expect(lista.body[0]).toMatchObject({ estado: 'vigente', sueldoBase: 980000, documentoFirmadoId: firmado.body.id });
    // El firmado queda en sus documentos y no se borra suelto.
    expect((await rrhh.delete(`/api/rrhh/trabajadores/${idTrabajadora}/documentos/${firmado.body.id}`)).status).toBe(409);

    // Un borrador que el trabajador no debe ver.
    await rrhh.post(`/api/rrhh/trabajadores/${idTrabajadora}/contratos`).send({ ...contrato, fechaInicio: '2026-12-01', jornadaHoras: 42, cargo: 'Gerenta' });
  });

  it('da acceso al portal y el trabajador ve solo lo suyo', async () => {
    const acceso = await rrhh.post(`/api/rrhh/trabajadores/${idTrabajadora}/acceso`).send({ email: 'camila@correo.cl' });
    expect(acceso.status).toBe(201);
    expect(acceso.body.passwordTemporal).toBeTruthy();
    expect((await rrhh.post(`/api/rrhh/trabajadores/${idTrabajadora}/acceso`).send({ email: 'otra@correo.cl' })).status).toBe(409);

    trabajadora = request.agent(app);
    const login = await trabajadora.post('/api/auth/login').send({ email: 'camila@correo.cl', password: acceso.body.passwordTemporal });
    expect(login.status).toBe(200);
    const sesion = await trabajadora.get('/api/auth/sesion');
    expect(sesion.body.empresaActiva).toMatchObject({ rol: 'trabajador', esTrabajador: true });

    // No entra a nada de la empresa.
    for (const ruta of ['/api/ventas', '/api/terceros', '/api/documentos', '/api/rrhh/trabajadores', '/api/empresa', '/api/reportes/tablero']) {
      expect((await trabajadora.get(ruta)).status, ruta).toBe(403);
    }

    const yo = await trabajadora.get('/api/portal/yo');
    expect(yo.status).toBe(200);
    expect(yo.body).toMatchObject({ rut: '15000111-0', cargo: 'Jefa de administración' });
    expect(yo.body.vacacionesAjusteNota).toBeUndefined();

    const docs = await trabajadora.get('/api/portal/documentos');
    expect(docs.body.map((d: { nombre: string }) => d.nombre)).toEqual(['contrato-firmado.pdf', 'certificado-antigüedad.pdf']);
    expect((await trabajadora.get(`/api/portal/documentos/${idDocPrivado}`)).status).toBe(404);
    const bajada = await trabajadora.get(`/api/portal/documentos/${idDocVisible}`).buffer(true).parse(comoBuffer);
    expect(bajada.status).toBe(200);

    const contratos = await trabajadora.get('/api/portal/contratos');
    expect(contratos.body).toHaveLength(1);
    expect(contratos.body[0]).toMatchObject({ id: idContrato, tieneFirmado: true });
    const contratoPdf = await trabajadora.get(`/api/portal/contratos/${idContrato}/pdf`).buffer(true).parse(comoBuffer);
    expect(contratoPdf.status).toBe(200);

    // Un administrador que no tiene ficha no tiene portal.
    expect((await admin.get('/api/portal/yo')).status).toBe(404);
  });

  it('pide vacaciones desde el portal sin pasarse del saldo, y RR.HH. las aprueba', async () => {
    const muchas = await trabajadora.post('/api/portal/vacaciones').send({ desde: '2027-01-04', hasta: '2027-06-30' });
    expect(muchas.status).toBe(409);

    const dias = await trabajadora.get('/api/portal/vacaciones/dias?desde=2027-01-04&hasta=2027-01-08');
    expect(dias.body.dias).toBe(5);

    const pedido = await trabajadora.post('/api/portal/vacaciones').send({ desde: '2027-01-04', hasta: '2027-01-08', comentario: 'Viaje' });
    expect(pedido.status).toBe(201);
    expect(pedido.body.dias).toBe(5);
    const cruce = await trabajadora.post('/api/portal/vacaciones').send({ desde: '2027-01-08', hasta: '2027-01-12' });
    expect(cruce.status).toBe(409);

    const pendientes = await rrhh.get('/api/rrhh/vacaciones?estado=solicitada');
    expect(pendientes.body).toHaveLength(1);
    const sinMotivo = await rrhh.post(`/api/rrhh/vacaciones/${pedido.body.id}/resolver`).send({ aprobar: false });
    expect(sinMotivo.status).toBe(400);
    expect((await rrhh.post(`/api/rrhh/vacaciones/${pedido.body.id}/resolver`).send({ aprobar: true })).status).toBe(200);

    const mias = await trabajadora.get('/api/portal/vacaciones');
    expect(mias.body.saldo.tomados).toBe(5);
    expect(mias.body.lista[0]).toMatchObject({ estado: 'aprobada', dias: 5 });
    const comprobante = await trabajadora.get(`/api/portal/vacaciones/${pedido.body.id}/comprobante`).buffer(true).parse(comoBuffer);
    expect(comprobante.status).toBe(200);
    expect((comprobante.body as Buffer).subarray(0, 4).toString()).toBe('%PDF');
    expect((await trabajadora.post(`/api/portal/vacaciones/${pedido.body.id}/anular`)).status).toBe(409);

    // RR.HH. puede registrar días adelantados y ajustar el saldo.
    const adelanto = await rrhh
      .post(`/api/rrhh/trabajadores/${idTrabajadora}/vacaciones`)
      .send({ desde: '2027-02-01', hasta: '2027-06-30', aprobar: true });
    expect(adelanto.status).toBe(201);
    expect(adelanto.body.avisos.join(' ')).toContain('adelanta');
    const ajuste = await rrhh.put(`/api/rrhh/trabajadores/${idTrabajadora}/vacaciones-ajuste`).send({ dias: 2.5, nota: 'Saldo anterior' });
    expect(ajuste.body.saldo.ajuste).toBe(2.5);
    expect((await rrhh.put(`/api/rrhh/trabajadores/${idTrabajadora}/vacaciones-ajuste`).send({ dias: 0.3 })).status).toBe(400);
  });

  it('el rol de trabajador se maneja desde la ficha, no desde Usuarios', async () => {
    const usuarios = await admin.get('/api/usuarios');
    const camila = usuarios.body.find((u: { email: string }) => u.email === 'camila@correo.cl');
    expect(camila.rol).toBe('trabajador');
    expect((await admin.patch(`/api/usuarios/${camila.id}`).send({ rol: 'ventas' })).status).toBe(409);
    expect((await admin.post('/api/usuarios').send({ nombre: 'X', email: 'x@correo.cl', rol: 'trabajador' })).status).toBe(400);
  });

  it('al desvincular termina el contrato y suspende el portal', async () => {
    const res = await rrhh
      .post(`/api/rrhh/trabajadores/${idTrabajadora}/desvincular`)
      .send({ fechaTermino: '2027-07-31', motivoTermino: 'Renuncia voluntaria (art. 159 N° 2)' });
    expect(res.status).toBe(200);
    expect((await trabajadora.get('/api/portal/yo')).status).toBe(403);
    const contratos = await rrhh.get(`/api/rrhh/trabajadores/${idTrabajadora}/contratos`);
    expect(contratos.body.find((c: { id: number }) => c.id === idContrato).estado).toBe('terminado');
    expect((await rrhh.get('/api/rrhh/trabajadores?estado=activo')).body).toHaveLength(1);

    expect((await rrhh.post(`/api/rrhh/trabajadores/${idTrabajadora}/reincorporar`)).status).toBe(200);
    expect((await trabajadora.get('/api/portal/yo')).status).toBe(200);
    expect((await rrhh.delete(`/api/rrhh/trabajadores/${idTrabajadora}/acceso`)).status).toBe(204);
    expect((await trabajadora.get('/api/portal/yo')).status).toBe(403);
  });
});
