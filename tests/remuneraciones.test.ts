/**
 * Pruebas de remuneraciones: el cálculo de la liquidación (sin base) y, si existe
 * TEST_DATABASE_URL, parámetros, liquidaciones, PDF, libro y centralización contra PostgreSQL.
 * Las de la API BORRAN todos los datos de esa base.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import request from 'supertest';
import { readSheet } from 'read-excel-file/node';
import { comoBuffer, entrarComo, prepararApp } from './ayuda.ts';
import {
  calcularFiniquito,
  calcularLiquidacion,
  diasDelMes,
  feriadoEnDiasCorridos,
  impuestoUnico,
  parametrosSchema,
  REFERENCIA,
  topeGratificacion,
  type EntradaLiquidacion,
} from '../shared/remuneraciones.ts';
import { LARGO_PREVIRED, isapreDesdeTexto } from '../server/services/previsionales.ts';

const p = REFERENCIA.valores;

const base: EntradaLiquidacion = {
  diasTrabajados: 30,
  horasExtra: 0,
  bonos: [],
  descuentos: [],
  contrato: { tipo: 'indefinido', sueldoBase: 950_000, jornadaHoras: 44, gratificacion: 'art50', colacion: 50_000, movilizacion: 40_000 },
  trabajador: { afp: 'habitat', salud: 'fonasa', isapre: null, planIsapreUf: null, cargasFamiliares: 0 },
};

describe('cálculo de la liquidación', () => {
  it('los parámetros de referencia son válidos', () => {
    expect(parametrosSchema.safeParse(p).success).toBe(true);
  });

  it('calcula un mes completo con gratificación topada', () => {
    const c = calcularLiquidacion(base, p);
    // 25 % de 950.000 = 237.500, pero el tope mensual es 4,75 × 553.553 / 12 = 219.114,7.
    expect(topeGratificacion(p.ingresoMinimo)).toBe(219_115);
    expect(c.totalImponible).toBe(1_169_115);
    expect(c.descuentosLegales.map((l) => l.monto)).toEqual([131_759, 81_838, 7_015]);
    expect(c.baseTributable).toBe(948_503);
    expect(c.impuesto).toBe(0); // 13,09 UTM: exento
    expect(c.totalNoImponible).toBe(90_000);
    expect(c.liquido).toBe(1_259_115 - 220_612);
    // Aportes: SIS 1,79 + 0,1 + 0,71 + 0,9 + mutual 0,93 sobre 1.169.115, y cesantía 2,4 %.
    expect(c.aportesEmpleador.map((a) => a.monto)).toEqual([20_927, 1_169, 8_301, 10_522, 28_059, 10_873]);
    expect(c.costoEmpresa).toBe(1_259_115 + c.totalAportes);
    expect(c.avisos).toEqual([]);
  });

  it('aplica la tabla del impuesto único', () => {
    // 2.000.000 / 72.440 = 27,6 UTM: 4 % menos 0,54 UTM.
    expect(impuestoUnico(2_000_000, 72_440)).toBe(40_882);
    expect(impuestoUnico(900_000, 72_440)).toBe(0);
    // Sobre 310 UTM: 40 % menos 38,82 UTM.
    expect(impuestoUnico(25_000_000, 72_440)).toBe(Math.round(25_000_000 * 0.4 - 38.82 * 72_440));
  });

  it('topa la base en 90 UF y cobra el adicional de isapre', () => {
    const c = calcularLiquidacion(
      {
        ...base,
        contrato: { ...base.contrato, sueldoBase: 5_000_000, gratificacion: 'sin', colacion: 0, movilizacion: 0 },
        trabajador: { afp: 'uno', salud: 'isapre', isapre: 'Colmena', planIsapreUf: 8, cargasFamiliares: 0 },
      },
      p,
    );
    expect(c.baseAfp).toBe(3_729_590);
    expect(c.baseAfc).toBe(5_000_000);
    const legal = Math.round(3_729_590 * 0.07);
    const plan = Math.round(8 * p.uf);
    expect(c.descuentosLegales.find((l) => l.concepto.startsWith('Adicional'))!.monto).toBe(plan - legal);
    // El adicional no rebaja la base tributable.
    expect(c.baseTributable).toBe(5_000_000 - Math.round(3_729_590 * 0.1046) - legal - 30_000);
  });

  it('paga días, horas extra, bonos, asignación familiar y descuenta anticipos', () => {
    const c = calcularLiquidacion(
      {
        ...base,
        diasTrabajados: 15,
        horasExtra: 10,
        bonos: [
          { nombre: 'Bono de producción', monto: 30_000, imponible: true },
          { nombre: 'Viático', monto: 20_000, imponible: false },
        ],
        descuentos: [{ nombre: 'Anticipo', monto: 100_000 }],
        contrato: { ...base.contrato, sueldoBase: 600_000, tipo: 'plazo_fijo' },
        trabajador: { ...base.trabajador, cargasFamiliares: 2 },
      },
      p,
    );
    // Hora extra: 600.000 / 30 × 28 / (4 × 44) × 1,5 = 4.772,7 → 10 horas = 47.727.
    expect(c.haberesImponibles.map((l) => l.monto)).toEqual([300_000, 47_727, 30_000, 94_432]);
    // Tramo A (hasta 649.039): 22.601 por carga.
    expect(c.asignacionFamiliar).toBe(45_202);
    expect(c.totalNoImponible).toBe(25_000 + 20_000 + 20_000 + 45_202);
    // Plazo fijo: el trabajador no cotiza cesantía; el empleador, 3 %.
    expect(c.descuentosLegales.some((l) => l.concepto.startsWith('Seguro'))).toBe(false);
    expect(c.aportesEmpleador.find((a) => a.concepto.startsWith('Seguro de cesantía'))!.monto).toBe(Math.round(472_159 * 0.03));
    expect(c.totalOtrosDescuentos).toBe(100_000);
    expect(c.costoEmpresa).toBe(c.totalHaberes - 45_202 + c.totalAportes);
  });

  it('avisa lo que conviene revisar', () => {
    const c = calcularLiquidacion({ ...base, contrato: { ...base.contrato, sueldoBase: 400_000 }, trabajador: { ...base.trabajador, afp: null } }, p);
    expect(c.avisos.join(' ')).toMatch(/ingreso mínimo/);
    expect(c.avisos.join(' ')).toMatch(/no tiene AFP/);
    expect(c.aportesEmpleador.some((a) => a.concepto.startsWith('Seguro de invalidez'))).toBe(false);
  });

  it('cuenta los días a pagar del mes', () => {
    expect(diasDelMes('2026-02', '2025-01-01', null)).toBe(30);
    expect(diasDelMes('2026-11', '2026-11-16', null)).toBe(15);
    expect(diasDelMes('2026-12', '2025-01-01', '2026-12-10')).toBe(10);
    expect(diasDelMes('2026-12', '2027-01-01', null)).toBe(0);
    expect(diasDelMes('2026-12', '2025-01-01', '2026-11-30')).toBe(0);
  });
});

describe('finiquito', () => {
  const comun = { avisoPrevioDado: false, otrosHaberes: [], descuentos: [], uf: 41_439.89 };

  it('pasa el feriado de días hábiles a días corridos', () => {
    // Desde el martes 1 de diciembre de 2026: 10 hábiles llegan al martes 15 (sábados, domingos y el 8 no cuentan).
    expect(feriadoEnDiasCorridos('2026-11-30', 10)).toBe(15);
    expect(feriadoEnDiasCorridos('2026-11-30', 10.5)).toBe(15.5);
    expect(feriadoEnDiasCorridos('2026-11-30', 0)).toBe(0);
  });

  it('paga años de servicio, aviso previo y feriado por necesidades de la empresa', () => {
    const c = calcularFiniquito({ ...comun, causal: 18, remuneracion: 1_000_000, diasFeriado: 10, fechaIngreso: '2020-03-01', fechaTermino: '2026-11-30' });
    // 6 años completos y 9 meses: la fracción sobre seis meses suma un año.
    expect(c.aniosServicio).toBe(6);
    expect(c.aniosIndemnizados).toBe(7);
    expect(c.indemnizacionAnios).toBe(7_000_000);
    expect(c.avisoPrevio).toBe(1_000_000);
    expect(c.feriado).toBe(500_000);
    expect(c.total).toBe(8_500_000);
    const avisado = calcularFiniquito({ ...comun, avisoPrevioDado: true, causal: 18, remuneracion: 1_000_000, diasFeriado: 0, fechaIngreso: '2020-03-01', fechaTermino: '2026-11-30' });
    expect(avisado.avisoPrevio).toBe(0);
  });

  it('no indemniza la renuncia, topa en 90 UF y 11 años y pide un año de servicio', () => {
    const renuncia = calcularFiniquito({ ...comun, causal: 4, remuneracion: 1_000_000, diasFeriado: 0, fechaIngreso: '2010-01-01', fechaTermino: '2026-11-30' });
    expect(renuncia.total).toBe(0);
    const largo = calcularFiniquito({ ...comun, causal: 18, remuneracion: 5_000_000, diasFeriado: 0, fechaIngreso: '2010-01-01', fechaTermino: '2026-11-30' });
    expect(largo.baseIndemnizacion).toBe(Math.round(90 * comun.uf));
    expect(largo.aniosIndemnizados).toBe(11);
    expect(largo.avisos.length).toBe(2);
    const corto = calcularFiniquito({ ...comun, causal: 18, remuneracion: 1_000_000, diasFeriado: 0, fechaIngreso: '2026-03-01', fechaTermino: '2026-11-30' });
    expect(corto.indemnizacionAnios).toBe(0);
    expect(corto.avisoPrevio).toBe(1_000_000);
  });
});

describe('archivos previsionales', () => {
  it('el registro de Previred mide 861 caracteres', () => {
    expect(LARGO_PREVIRED).toBe(861);
  });

  it('reconoce las isapres escritas a mano', () => {
    expect(isapreDesdeTexto('Isapre Banmédica')?.previred).toBe('01');
    expect(isapreDesdeTexto('NUEVA MAS VIDA')?.lre).toBe(43);
    expect(isapreDesdeTexto('Otra')).toBeNull();
  });
});

const URL_PRUEBAS = process.env.TEST_DATABASE_URL;

describe.skipIf(!URL_PRUEBAS)('Remuneraciones', () => {
  let app: import('express').Express;
  let cerrarDb: () => Promise<void>;
  type Agente = ReturnType<typeof request.agent>;
  let admin: Agente;
  let rrhh: Agente;
  let contador: Agente;
  let vendedor: Agente;
  let otraEmpresa: Agente;
  let idCamila = 0;
  let idPedro = 0;
  let liqCamila = 0;
  let liqPedro = 0;
  const MES = '2026-12';

  const camila = {
    rut: '15.000.111-0',
    nombres: 'Camila Andrea',
    apellidoPaterno: 'Rojas',
    fechaIngreso: '2024-01-01',
    cargo: 'Jefa de administración',
    afp: 'modelo',
    salud: 'isapre',
    isapre: 'Colmena',
    planIsapreUf: 3,
    sexo: 'F',
  };
  const pedro = {
    rut: '16.000.222-0',
    nombres: 'Pedro',
    apellidoPaterno: 'Muñoz',
    fechaIngreso: '2026-12-16',
    cargo: 'Bodeguero',
    afp: 'capital',
    salud: 'fonasa',
    cargasFamiliares: 2,
  };
  const contratoBase = {
    funciones: 'Las propias del cargo.',
    lugarTrabajo: 'Av. Providencia 1234, Providencia',
    distribucionJornada: 'Lunes a viernes de 9:00 a 18:00',
    colacion: 0,
    movilizacion: 0,
  };

  async function contratar(id: number, contrato: Record<string, unknown>) {
    const res = await rrhh.post(`/api/rrhh/trabajadores/${id}/contratos`).send({ ...contratoBase, ...contrato });
    expect(res.status).toBe(201);
    expect((await rrhh.post(`/api/rrhh/contratos/${res.body.id}/vigente`)).status).toBe(200);
  }

  beforeAll(async () => {
    ({ app, cerrarDb } = await prepararApp(URL_PRUEBAS!));
    const a = await entrarComo(app, { rut: '76543210-3', email: 'admin@sueldos.cl', rol: 'administrador' });
    admin = a.agente;
    rrhh = (await entrarComo(app, { rut: '', email: 'personas@sueldos.cl', rol: 'rrhh', empresaId: a.empresaId })).agente;
    contador = (await entrarComo(app, { rut: '', email: 'conta@sueldos.cl', rol: 'contabilidad', empresaId: a.empresaId })).agente;
    vendedor = (await entrarComo(app, { rut: '', email: 'ventas@sueldos.cl', rol: 'ventas', empresaId: a.empresaId })).agente;
    otraEmpresa = (await entrarComo(app, { rut: '11111111-1', email: 'admin@otra-sueldos.cl', rol: 'administrador' })).agente;
    expect((await admin.post('/api/cuentas/plan-base')).status).toBe(201);

    idCamila = (await rrhh.post('/api/rrhh/trabajadores').send(camila)).body.id;
    idPedro = (await rrhh.post('/api/rrhh/trabajadores').send(pedro)).body.id;
    await contratar(idCamila, {
      tipo: 'indefinido',
      fechaInicio: '2024-01-01',
      cargo: 'Jefa de administración',
      jornadaHoras: 44,
      sueldoBase: 950000,
      gratificacion: 'art50',
      colacion: 40000,
      movilizacion: 30000,
    });
    await contratar(idPedro, {
      tipo: 'plazo_fijo',
      fechaInicio: '2026-12-16',
      fechaTermino: '2027-03-15',
      cargo: 'Bodeguero',
      jornadaHoras: 42,
      sueldoBase: 600000,
      gratificacion: 'sin',
    });
  });

  afterAll(async () => {
    await cerrarDb?.();
  });

  it('propone los parámetros de referencia y exige guardarlos antes de calcular', async () => {
    expect((await vendedor.get(`/api/remuneraciones/parametros/${MES}`)).status).toBe(403);
    expect((await rrhh.get('/api/remuneraciones/parametros/2026-13')).status).toBe(400);
    const res = await rrhh.get(`/api/remuneraciones/parametros/${MES}`);
    expect(res.body).toMatchObject({ guardados: false, valores: REFERENCIA.valores });
    expect((await rrhh.post(`/api/remuneraciones/periodos/${MES}/generar`)).status).toBe(409);

    const malo = await rrhh.put(`/api/remuneraciones/parametros/${MES}`).send({ ...REFERENCIA.valores, uf: -1 });
    expect(malo.status).toBe(400);
    const ok = await rrhh.put(`/api/remuneraciones/parametros/${MES}`).send(REFERENCIA.valores);
    expect(ok.body).toEqual({ recalculadas: 0 });
    expect((await rrhh.get(`/api/remuneraciones/parametros/${MES}`)).body.guardados).toBe(true);
    // El mes siguiente parte con los del último mes guardado, pero sin guardar.
    const enero = (await rrhh.get('/api/remuneraciones/parametros/2027-01')).body;
    expect(enero).toMatchObject({ guardados: false, valores: REFERENCIA.valores });
    expect(enero.origen).toMatch(/Diciembre 2026/i);
  });

  it('genera los borradores del mes con los días de cada uno', async () => {
    const antes = (await rrhh.get(`/api/remuneraciones/periodos/${MES}`)).body;
    expect(antes.filas.map((f: { trabajador: { id: number }; diasSugeridos: number }) => [f.trabajador.id, f.diasSugeridos])).toEqual(
      expect.arrayContaining([
        [idCamila, 30],
        [idPedro, 16],
      ]),
    );
    const res = await rrhh.post(`/api/remuneraciones/periodos/${MES}/generar`);
    expect(res.body).toEqual({ creadas: 2, sinContrato: [] });
    expect((await rrhh.post(`/api/remuneraciones/periodos/${MES}/generar`)).body.creadas).toBe(0);

    const mes = (await rrhh.get(`/api/remuneraciones/periodos/${MES}`)).body;
    const fila = (id: number) => mes.filas.find((f: { trabajador: { id: number } }) => f.trabajador.id === id).liquidacion;
    liqCamila = fila(idCamila).id;
    liqPedro = fila(idPedro).id;
    // 950.000 más gratificación con tope (219.115).
    expect(fila(idCamila).calculo.totalImponible).toBe(1_169_115);
    expect(fila(idCamila).calculo.montos.adicionalIsapre).toBe(Math.round(3 * REFERENCIA.valores.uf) - 81_838);
    // Pedro entra el 16: 16 días de 600.000, y 2 cargas en el primer tramo.
    expect(fila(idPedro).diasTrabajados).toBe(16);
    expect(fila(idPedro).calculo.montos.sueldo).toBe(320_000);
    expect(fila(idPedro).calculo.asignacionFamiliar).toBe(45_202);
    expect(mes.totales.liquidaciones).toBe(2);
    expect(mes.totales.liquido).toBe(fila(idCamila).calculo.liquido + fila(idPedro).calculo.liquido);
  });

  it('edita el borrador y lo recalcula al cambiar los parámetros', async () => {
    const datos = {
      diasTrabajados: 16,
      horasExtra: 4,
      bonos: [{ nombre: 'Bono de producción', monto: 50_000, imponible: true }],
      descuentos: [{ nombre: 'Anticipo', monto: 100_000 }],
    };
    const res = await rrhh.put(`/api/remuneraciones/liquidaciones/${liqPedro}`).send(datos);
    expect(res.status).toBe(200);
    expect(res.body.calculo.montos).toMatchObject({ sueldo: 320_000, bonosImponibles: 50_000, gratificacion: 0 });
    expect(res.body.calculo.montos.horasExtra).toBeGreaterThan(0);
    expect(res.body.calculo.totalOtrosDescuentos).toBe(100_000);
    expect((await rrhh.put(`/api/remuneraciones/liquidaciones/${liqPedro}`).send({ ...datos, diasTrabajados: 31 })).status).toBe(400);

    const nuevos = { ...REFERENCIA.valores, uf: 41_500 };
    expect((await rrhh.put(`/api/remuneraciones/parametros/${MES}`).send(nuevos)).body).toEqual({ recalculadas: 2 });
    const camila = (await rrhh.get(`/api/remuneraciones/liquidaciones/${liqCamila}`)).body;
    expect(camila.parametros.uf).toBe(41_500);
    expect(camila.calculo.montos.adicionalIsapre).toBe(3 * 41_500 - 81_838);
    await rrhh.put(`/api/remuneraciones/parametros/${MES}`).send(REFERENCIA.valores);
  });

  it('muestra el borrador en PDF y emite la liquidación a los documentos del trabajador', async () => {
    const borrador = await rrhh.get(`/api/remuneraciones/liquidaciones/${liqCamila}/pdf`).buffer(true).parse(comoBuffer);
    expect(borrador.status).toBe(200);
    expect((borrador.body as Buffer).subarray(0, 4).toString()).toBe('%PDF');

    const res = await rrhh.post(`/api/remuneraciones/liquidaciones/${liqCamila}/emitir`);
    expect(res.status).toBe(200);
    expect(res.body.estado).toBe('emitida');
    expect(res.body.documentoId).toBeGreaterThan(0);
    expect((await rrhh.post(`/api/remuneraciones/liquidaciones/${liqCamila}/emitir`)).status).toBe(409);
    expect((await rrhh.put(`/api/remuneraciones/liquidaciones/${liqCamila}`).send({ diasTrabajados: 30 })).status).toBe(409);
    expect((await rrhh.delete(`/api/remuneraciones/liquidaciones/${liqCamila}`)).status).toBe(409);

    const docs = (await rrhh.get(`/api/rrhh/trabajadores/${idCamila}/documentos`)).body;
    expect(docs).toEqual([expect.objectContaining({ categoria: 'liquidacion', visibleTrabajador: true, nombre: 'liquidacion-2026-12-15000111-0.pdf' })]);
    const emitido = await rrhh.get(`/api/remuneraciones/liquidaciones/${liqCamila}/pdf`).buffer(true).parse(comoBuffer);
    expect((emitido.body as Buffer).subarray(0, 4).toString()).toBe('%PDF');

    expect((await rrhh.post(`/api/remuneraciones/periodos/${MES}/emitir`)).body).toEqual({ emitidas: 1, sinContrato: [] });
    expect((await otraEmpresa.get(`/api/remuneraciones/liquidaciones/${liqCamila}`)).status).toBe(404);
  });

  it('arma el libro de remuneraciones en Excel', async () => {
    const res = await rrhh.get(`/api/remuneraciones/periodos/${MES}/excel`).buffer(true).parse(comoBuffer);
    expect(res.status).toBe(200);
    const filas = await readSheet(res.body as Buffer);
    expect(filas).toHaveLength(4);
    expect(filas[3]?.[1]).toBe('TOTAL');
    const mes = (await rrhh.get(`/api/remuneraciones/periodos/${MES}`)).body;
    expect(filas[3]?.[17]).toBe(mes.totales.liquido);
  });

  it('centraliza las remuneraciones emitidas del mes', async () => {
    const mes = (await rrhh.get(`/api/remuneraciones/periodos/${MES}`)).body;
    const t = mes.totales;
    const res = await contador.post('/api/contabilidad/centralizar').send({ periodo: MES, tipos: ['remuneraciones'] });
    expect(res.status).toBe(200);
    const r = res.body.resultados[0];
    expect(r).toMatchObject({ tipo: 'remuneraciones', accion: 'creado' });
    const asiento = (await contador.get(`/api/contabilidad/asientos/${r.asientoId}`)).body;
    const lineas = asiento.lineas as { codigo: string; debe: number; haber: number }[];
    const debe = (codigo: string) => lineas.filter((l) => l.codigo === codigo).reduce((s, l) => s + l.debe, 0);
    const haber = (codigo: string) => lineas.filter((l) => l.codigo === codigo).reduce((s, l) => s + l.haber, 0);
    const asignaciones = mes.filas.reduce((s: number, f: { liquidacion: { calculo: { asignacionFamiliar: number } } }) => s + f.liquidacion.calculo.asignacionFamiliar, 0);
    expect(debe('4.1.02')).toBe(t.totalHaberes - asignaciones);
    expect(debe('4.1.03')).toBe(t.aportesEmpleador);
    expect(haber('2.1.03')).toBe(t.liquido);
    expect(haber('2.1.05')).toBe(t.impuesto);
    expect(haber('1.1.09')).toBe(100_000);
    expect(lineas.reduce((s, l) => s + l.debe - l.haber, 0)).toBe(0);
  });

  it('arma el archivo de Previred y el Libro de Remuneraciones Electrónico', async () => {
    expect((await rrhh.get('/api/remuneraciones/periodos/2027-01/previred')).status).toBe(409);
    // A Pedro le falta el sexo en la ficha, y falta la comuna en los parámetros.
    const sinSexo = await rrhh.get(`/api/remuneraciones/periodos/${MES}/previred`);
    expect(sinSexo.status).toBe(422);
    expect(sinSexo.body.errores).toEqual(['Pedro Muñoz: falta el sexo en la ficha.']);
    const ficha = (await rrhh.get(`/api/rrhh/trabajadores/${idPedro}`)).body;
    expect((await rrhh.put(`/api/rrhh/trabajadores/${idPedro}`).send({ ...pedro, sexo: 'M', rut: ficha.rut })).status).toBe(200);

    const res = await rrhh.get(`/api/remuneraciones/periodos/${MES}/previred`).buffer(true).parse(comoBuffer);
    expect(res.status).toBe(200);
    expect(res.headers['content-disposition']).toMatch(/previred_76543210_202612\.txt/);
    const lineas = (res.body as Buffer).toString('latin1').split('\r\n').filter(Boolean);
    expect(lineas).toHaveLength(2);
    for (const l of lineas) expect(l).toHaveLength(861);
    const [lCamila, lPedro] = lineas as [string, string];
    // Van ordenados por nombre: Camila Andrea Rojas y luego Pedro Muñoz.
    expect(lCamila.slice(0, 12)).toBe('000150001110');
    expect(lCamila.slice(12, 42).trim()).toBe('ROJAS');
    expect(lCamila.slice(172, 174)).toBe('34'); // AFP Modelo
    expect(lCamila.slice(615, 617)).toBe('04'); // Colmena
    expect(lPedro.slice(12, 42).trim()).toBe('MUÑOZ');
    expect(lPedro.slice(122, 124)).toBe('16'); // días trabajados
    expect(lPedro.slice(126, 128)).toBe('07'); // contratación a plazo fijo en el mes
    expect(lPedro.slice(128, 138)).toBe('16/12/2026');
    expect(lPedro.slice(148, 149)).toBe('A');
    expect(lPedro.slice(615, 617)).toBe('07'); // Fonasa

    const sinComuna = await rrhh.get(`/api/remuneraciones/periodos/${MES}/lre`);
    expect(sinComuna.status).toBe(422);
    expect(sinComuna.body.errores[0]).toMatch(/comuna/);
    await rrhh.put(`/api/remuneraciones/parametros/${MES}`).send({ ...REFERENCIA.valores, comunaServicios: 13123, organismoLey16744: 1 });
    const lre = await rrhh.get(`/api/remuneraciones/periodos/${MES}/lre`).buffer(true).parse(comoBuffer);
    expect(lre.status).toBe(200);
    expect(lre.headers['content-disposition']).toMatch(/76543210_202612\.csv/);
    const filas = (lre.body as Buffer).toString('latin1').split('\r\n').filter(Boolean).map((f) => f.split(';'));
    expect(filas).toHaveLength(3);
    const columna = (codigo: number) => filas[0]!.findIndex((c) => c.endsWith(`(${codigo})`));
    expect(filas[0]![0]).toBe('Rut trabajador(1101)');
    expect(filas.every((f) => f.length === filas[0]!.length)).toBe(true);
    const camilaLre = filas.find((f) => f[0] === '15000111-0')!;
    expect(camilaLre[columna(1106)]).toBe('13123');
    expect(camilaLre[columna(1105)]).toBe('13');
    expect(camilaLre[columna(1141)]).toBe('103');
    expect(camilaLre[columna(1143)]).toBe('4');
    expect(camilaLre[columna(1152)]).toBe('1');
    const liq = (await rrhh.get(`/api/remuneraciones/liquidaciones/${liqCamila}`)).body;
    expect(Number(camilaLre[columna(5501)])).toBe(liq.calculo.liquido);
    const pedroLre = filas.find((f) => f[0] === '16000222-0')!;
    expect(pedroLre[columna(3188)]).toBe('100000');
    expect(pedroLre[columna(1114)]).toBe('A');
  });

  it('anula una emitida, la saca del portal y permite rehacerla', async () => {
    expect((await rrhh.post(`/api/remuneraciones/liquidaciones/${liqCamila}/anular`).send({ motivo: '' })).status).toBe(400);
    const res = await rrhh.post(`/api/remuneraciones/liquidaciones/${liqCamila}/anular`).send({ motivo: 'Faltó el bono de diciembre' });
    expect(res.status).toBe(200);
    const docs = (await rrhh.get(`/api/rrhh/trabajadores/${idCamila}/documentos`)).body;
    expect(docs[0]).toMatchObject({ categoria: 'liquidacion', visibleTrabajador: false });
    expect((await rrhh.post(`/api/remuneraciones/liquidaciones/${liqCamila}/anular`).send({ motivo: 'Otra vez' })).status).toBe(409);

    const nueva = await rrhh.post('/api/remuneraciones/liquidaciones').send({
      trabajadorId: idCamila,
      periodo: MES,
      diasTrabajados: 30,
      bonos: [{ nombre: 'Bono de diciembre', monto: 80_000, imponible: true }],
    });
    expect(nueva.status).toBe(201);
    const repetida = await rrhh.post('/api/remuneraciones/liquidaciones').send({ trabajadorId: idCamila, periodo: MES, diasTrabajados: 30 });
    expect(repetida.status).toBe(409);
    const enero = await rrhh.post('/api/remuneraciones/liquidaciones').send({ trabajadorId: idPedro, periodo: '2027-01', diasTrabajados: 30 });
    expect(enero.status).toBe(409);
    expect(enero.body.error).toMatch(/parámetros/);
  });

  it('prepara el finiquito de un trabajador desvinculado', async () => {
    expect((await rrhh.get(`/api/remuneraciones/finiquitos/${idCamila}`)).status).toBe(409);
    const malo = await rrhh.post(`/api/rrhh/trabajadores/${idCamila}/desvincular`).send({ fechaTermino: '2026-12-31', causalTermino: 99, motivoTermino: 'x' });
    expect(malo.status).toBe(400);
    const res = await rrhh
      .post(`/api/rrhh/trabajadores/${idCamila}/desvincular`)
      .send({ fechaTermino: '2026-12-31', causalTermino: 18, motivoTermino: 'Reestructuración del área' });
    expect(res.status).toBe(200);

    const sugerencia = (await rrhh.get(`/api/remuneraciones/finiquitos/${idCamila}`)).body;
    expect(sugerencia).toMatchObject({ causal: 18, fechaTermino: '2026-12-31', ultimoFiniquito: null });
    // Sueldo, gratificación con tope, colación y movilización.
    expect(sugerencia.remuneracion.total).toBe(950_000 + 219_115 + 40_000 + 30_000);

    const datos = { causal: 18, avisoPrevioDado: false, remuneracion: 1_239_115, diasFeriado: 0, descuentos: [{ nombre: 'Préstamo', monto: 39_115 }] };
    const calculo = (await rrhh.post(`/api/remuneraciones/finiquitos/${idCamila}/calcular`).send(datos)).body;
    expect(calculo).toMatchObject({ aniosServicio: 3, aniosIndemnizados: 3, indemnizacionAnios: 3 * 1_239_115, avisoPrevio: 1_239_115 });
    expect(calculo.total).toBe(4 * 1_239_115 - 39_115);

    const hecho = await rrhh.post(`/api/remuneraciones/finiquitos/${idCamila}`).send(datos);
    expect(hecho.status).toBe(201);
    const docs = (await rrhh.get(`/api/rrhh/trabajadores/${idCamila}/documentos`)).body;
    expect(docs).toEqual(expect.arrayContaining([expect.objectContaining({ id: hecho.body.documentoId, categoria: 'finiquito', visibleTrabajador: false })]));
    const pdf = await rrhh.get(`/api/rrhh/trabajadores/${idCamila}/documentos/${hecho.body.documentoId}`).buffer(true).parse(comoBuffer);
    expect((pdf.body as Buffer).subarray(0, 4).toString()).toBe('%PDF');
    expect((await vendedor.get(`/api/remuneraciones/finiquitos/${idCamila}`)).status).toBe(403);
  });
});
