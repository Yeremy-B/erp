/**
 * Pruebas de facturación electrónica: armado del DTE (sin base) y emisión simulada y por un
 * proveedor falso contra PostgreSQL. Las de la API BORRAN todos los datos de TEST_DATABASE_URL.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { comoBuffer, entrarComo, prepararApp } from './ayuda.ts';
import { armarDte, clienteLibreDte, estadoDesdeRevision, textoSii, xmlDteSimulado, type ClienteDte } from '../server/services/dte.ts';
import type { DocumentoVentaCompleto } from '../server/services/ventas.ts';
import { codigoReferenciaNotaCredito, configuracionDteSchema, tipoDteDe, type ConfiguracionDte } from '../shared/dte.ts';

const URL_PRUEBAS = process.env.TEST_DATABASE_URL;

const config: ConfiguracionDte = {
  proveedor: 'simulado',
  giro: 'Venta de artículos de ferretería',
  actecos: [475201],
  codigoSucursal: null,
  resolucionNumero: 0,
  resolucionFecha: '2026-12-01',
};

/** Documento mínimo para armar un DTE sin pasar por la base. */
function documento(parcial: Partial<DocumentoVentaCompleto>): DocumentoVentaCompleto {
  return {
    tipo: 'factura',
    folio: 7,
    fecha: '2026-12-15',
    fechaVencimiento: '2027-01-14',
    clienteRut: '22222222-2',
    clienteRazonSocial: 'Cliente Uno SpA',
    clienteGiro: 'Comercio al por menor de artículos varios y otras actividades',
    clienteDireccion: 'Av. Siempre Viva 123',
    clienteComuna: 'Santiago',
    clienteCiudad: 'Santiago',
    neto: 0,
    exento: 0,
    iva: 0,
    total: 0,
    motivo: null,
    lineas: [],
    empresa: { rut: '77123456-9', razonSocial: 'Ferretería Ñandú Ltda.', giro: 'Ferretería', direccion: 'Calle 1', comuna: 'Ñuñoa', ciudad: 'Santiago' },
    ...parcial,
  } as unknown as DocumentoVentaCompleto;
}

const linea = (monto: number, extra: Record<string, unknown> = {}) => ({
  codigo: 'P-1',
  descripcion: 'Martillo',
  cantidad: 1,
  unidad: 'UN',
  precioUnitario: monto,
  descuento: 0,
  exento: false,
  monto,
  ...extra,
});

describe('armado del DTE', () => {
  it('elige el tipo del SII según el documento y si es exento', () => {
    expect(tipoDteDe('factura', 1000, 0)).toBe(33);
    expect(tipoDteDe('factura', 0, 1000)).toBe(34);
    expect(tipoDteDe('boleta', 1000, 500)).toBe(39);
    expect(tipoDteDe('boleta', 0, 500)).toBe(41);
    expect(tipoDteDe('nota_credito', 1000, 0)).toBe(61);
    expect(tipoDteDe('cotizacion', 1000, 0)).toBeNull();
    expect(codigoReferenciaNotaCredito(1190, 1190, 0)).toBe(1);
    expect(codigoReferenciaNotaCredito(500, 1190, 0)).toBe(3);
    expect(codigoReferenciaNotaCredito(690, 1190, 500)).toBe(3);
  });

  it('limpia los textos y los corta al largo del SII', () => {
    expect(textoSii('  Línea\n“uno” – dos 😀 ', 100)).toBe('Línea "uno" - dos');
    expect(textoSii('abcdef', 3)).toBe('abc');
    expect(configuracionDteSchema.safeParse({ ...config, actecos: [12345] }).success).toBe(false);
    expect(configuracionDteSchema.safeParse({ ...config, giro: 'x'.repeat(81) }).success).toBe(false);
  });

  it('arma una factura con forma de pago, actividad y totales', () => {
    const doc = documento({ neto: 10000, iva: 1900, total: 11900, lineas: [linea(10000)] as never });
    const dte = armarDte(doc, 33, config, 15);
    const e = dte.Encabezado as Record<string, Record<string, unknown>>;
    expect(e.IdDoc).toEqual({ TipoDTE: 33, Folio: 15, FchEmis: '2026-12-15', FmaPago: 2, FchVenc: '2027-01-14' });
    expect(e.Emisor).toMatchObject({ RUTEmisor: '77123456-9', GiroEmis: config.giro, Acteco: [475201], CmnaOrigen: 'Ñuñoa' });
    expect(e.Receptor!.GiroRecep).toHaveLength(40);
    expect(e.Totales).toEqual({ MntNeto: 10000, TasaIVA: 19, IVA: 1900, MntTotal: 11900 });
    expect(dte.Detalle[0]).toMatchObject({ NroLinDet: 1, CdgItem: { TpoCodigo: 'INT1', VlrCodigo: 'P-1' }, PrcItem: 10000, MontoItem: 10000 });
    const xml = xmlDteSimulado(dte).toString('latin1');
    expect(xml).toContain('encoding="ISO-8859-1"');
    expect(xml).toContain('<Documento ID="T33F15">');
    expect(xml).toContain('<RznSoc>Ferretería Ñandú Ltda.</RznSoc>');
    expect(xml).toContain('<Acteco>475201</Acteco>');
    expect(xml.indexOf('<Encabezado>')).toBeLessThan(xml.indexOf('<Detalle>'));
  });

  it('en la boleta lleva precios con IVA y cuadra el total con el documento', () => {
    // Tres líneas de 101 neto: con IVA son 120 cada una (360), pero el documento suma 303 + 58 = 361.
    // El peso que falta se ajusta en la línea afecta de mayor monto.
    const doc = documento({
      tipo: 'boleta',
      clienteRut: null,
      clienteRazonSocial: null,
      clienteDireccion: null,
      clienteComuna: null,
      clienteCiudad: null,
      neto: 303,
      exento: 500,
      iva: 58,
      total: 861,
      lineas: [linea(101), linea(101), linea(101), linea(500, { exento: true })] as never,
    });
    const dte = armarDte(doc, 39, config, 1);
    const e = dte.Encabezado as Record<string, Record<string, unknown>>;
    expect(e.IdDoc).toEqual({ TipoDTE: 39, Folio: 1, FchEmis: '2026-12-15', IndServicio: 3 });
    expect(e.Emisor).toHaveProperty('RznSocEmisor');
    expect(e.Emisor).not.toHaveProperty('Acteco');
    expect(e.Receptor).toEqual({ RUTRecep: '66666666-6' });
    expect(e.Totales).toEqual({ MntNeto: 303, MntExe: 500, IVA: 58, MntTotal: 861 });
    expect(dte.Detalle.map((d) => d.MontoItem)).toEqual([121, 120, 120, 500]);
    expect(dte.Detalle[3]).toMatchObject({ IndExe: 1, PrcItem: 500 });
  });

  it('la nota de crédito referencia el DTE que corrige', () => {
    const doc = documento({ tipo: 'nota_credito', fechaVencimiento: null, neto: 1000, iva: 190, total: 1190, lineas: [linea(1000)] as never });
    const dte = armarDte(doc, 61, config, 3, { tipoDte: 33, folioDte: 15, fecha: '2026-12-10', codigo: 1, razon: 'Anula factura' });
    expect((dte.Encabezado.IdDoc as Record<string, unknown>).FmaPago).toBeUndefined();
    expect(dte.Referencia).toEqual([{ NroLinRef: 1, TpoDocRef: 33, FolioRef: 15, FchRef: '2026-12-10', CodRef: 1, RazonRef: 'Anula factura' }]);
  });

  it('lee el estado de revisión de LibreDTE', () => {
    expect(estadoDesdeRevision('EPR - Envío Procesado')).toBe('aceptado');
    expect(estadoDesdeRevision('ACEPTADO CON REPAROS')).toBe('aceptado_reparos');
    expect(estadoDesdeRevision('RCT - Rechazado por Error en Carátula')).toBe('rechazado');
    expect(estadoDesdeRevision(null)).toBe('enviado');
  });

  it('habla con LibreDTE en certificación y con el hash en Basic Auth', async () => {
    const llamadas: { url: string; init: RequestInit }[] = [];
    const respuestas = [
      () => Response.json({ emisor: 77123456, receptor: 22222222, dte: 33, codigo: 'abc' }),
      () => Response.json({ folio: 120, dte: 33, track_id: 99887766, revision_estado: null, xml: Buffer.from('<DTE/>').toString('base64') }),
      () => new Response(Buffer.from('%PDF-1.4 falso')),
    ];
    const falso = (async (url: string, init: RequestInit) => {
      llamadas.push({ url, init });
      return respuestas[llamadas.length - 1]!();
    }) as unknown as typeof fetch;
    const cliente = clienteLibreDte({ url: 'https://libredte.ejemplo/', hash: 'mihash', fetch: falso });
    const doc = documento({ neto: 1000, iva: 190, total: 1190, lineas: [linea(1000)] as never });
    const r = await cliente.emitir((folio) => armarDte(doc, 33, config, folio), '77.123.456-9');
    expect(r).toMatchObject({ folio: 120, estado: 'enviado', trackId: '99887766' });
    expect(r.xml?.toString()).toBe('<DTE/>');
    expect(r.pdf?.subarray(0, 4).toString()).toBe('%PDF');
    expect(llamadas[0]!.url).toBe('https://libredte.ejemplo/api/dte/documentos/emitir?normalizar=0&formato=json&links=0&email=0&_contribuyente_certificacion=1');
    expect((llamadas[0]!.init.headers as Record<string, string>).Authorization).toBe(`Basic ${Buffer.from('X:mihash').toString('base64')}`);
    const cuerpo = JSON.parse(String(llamadas[0]!.init.body));
    expect(cuerpo.Encabezado.IdDoc.Folio).toBeUndefined();
    expect(JSON.parse(String(llamadas[1]!.init.body))).toEqual({ emisor: 77123456, receptor: 22222222, dte: 33, codigo: 'abc' });
    expect(llamadas[2]!.url).toContain('/api/dte/dte_emitidos/pdf/33/120/77123456?');
  });
});

describe.skipIf(!URL_PRUEBAS)('Facturación electrónica en la API', () => {
  let app: import('express').Express;
  let cerrarDb: () => Promise<void>;
  type Agente = Awaited<ReturnType<typeof entrarComo>>['agente'];
  let admin: Agente;
  let vendedor: Agente;
  let clienteId: number;
  let clienteSinGiroId: number;

  const lineaApi = (precio: number) => ({ descripcion: 'Servicio de prueba', cantidad: 1, unidad: 'UN', precioUnitario: precio });

  async function emitirInterno(datos: Record<string, unknown>) {
    const r = await vendedor.post('/api/ventas').send({ fecha: '2026-12-15', ...datos });
    expect(r.status).toBe(201);
    return r.body.id as number;
  }

  beforeAll(async () => {
    ({ app, cerrarDb } = await prepararApp(URL_PRUEBAS!));
    const a = await entrarComo(app, { rut: '77123456-9', email: 'admin@dte.cl', rol: 'administrador' });
    admin = a.agente;
    vendedor = (await entrarComo(app, { rut: '', email: 'ventas@dte.cl', rol: 'ventas', empresaId: a.empresaId })).agente;
    await admin.put('/api/empresa').send({
      rut: '77123456-9',
      razonSocial: 'Ferretería Prueba Ltda.',
      giro: 'Ferretería',
      direccion: 'Calle Uno 123',
      comuna: 'Ñuñoa',
      ciudad: 'Santiago',
    });
    const c = await admin.post('/api/terceros').send({
      rut: '22222222-2',
      razonSocial: 'Cliente Uno SpA',
      giro: 'Comercio',
      direccion: 'Av. Siempre Viva 123',
      comuna: 'Santiago',
      ciudad: 'Santiago',
      esCliente: true,
    });
    clienteId = c.body.id;
    const s = await admin.post('/api/terceros').send({ rut: '11111111-1', razonSocial: 'Sin Giro SpA', esCliente: true });
    clienteSinGiroId = s.body.id;
  });

  afterAll(async () => {
    delete process.env.LIBREDTE_HASH;
    await cerrarDb?.();
  });

  it('pide la configuración antes de emitir, y solo el administrador la guarda', async () => {
    const id = await emitirInterno({ tipo: 'factura', terceroId: clienteId, lineas: [lineaApi(10000)] });
    expect((await vendedor.post(`/api/ventas/${id}/dte`)).status).toBe(409);
    const actual = await vendedor.get('/api/dte/configuracion');
    expect(actual.body).toEqual({ configuracion: null, disponibles: ['simulado'] });
    expect((await vendedor.put('/api/dte/configuracion').send(config)).status).toBe(403);
    expect((await admin.put('/api/dte/configuracion').send({ ...config, proveedor: 'libredte' })).status).toBe(409);
    const r = await admin.put('/api/dte/configuracion').send(config);
    expect(r.status).toBe(200);
    expect(r.body.configuracion).toEqual(config);
  });

  it('emite una factura en la simulación, con folio propio, XML y PDF marcado', async () => {
    const id = await emitirInterno({ tipo: 'factura', terceroId: clienteId, lineas: [lineaApi(20000)] });
    const r = await vendedor.post(`/api/ventas/${id}/dte`);
    expect(r.status).toBe(201);
    expect(r.body.dte).toMatchObject({ proveedor: 'simulado', ambiente: 'simulacion', tipoDte: 33, folioDte: 1, estado: 'aceptado', tieneXml: true, tienePdf: false });
    expect((await vendedor.post(`/api/ventas/${id}/dte`)).status).toBe(409);

    const xml = await vendedor.get(`/api/ventas/${id}/dte/xml`).buffer(true).parse(comoBuffer);
    expect(xml.status).toBe(200);
    const texto = (xml.body as Buffer).toString('latin1');
    expect(texto).toContain('<TipoDTE>33</TipoDTE>');
    expect(texto).toContain('<Folio>1</Folio>');
    expect(texto).toContain('<CmnaOrigen>Ñuñoa</CmnaOrigen>');
    expect(texto).toContain('<MntTotal>23800</MntTotal>');
    expect((await vendedor.get(`/api/ventas/${id}/dte/pdf`)).status).toBe(404);

    const lista = await vendedor.get('/api/ventas?tipo=factura');
    expect(lista.body.find((d: { id: number }) => d.id === id)).toMatchObject({ folioDte: 1, estadoDte: 'aceptado' });
    const emisiones = await vendedor.get('/api/dte/emisiones');
    expect(emisiones.body[0]).toMatchObject({ documentoId: id, folioDte: 1, tipoDte: 33 });

    const pdf = await vendedor.get(`/api/ventas/${id}/pdf`).buffer(true).parse(comoBuffer);
    expect(pdf.status).toBe(200);
    expect((pdf.body as Buffer).subarray(0, 4).toString()).toBe('%PDF');

    const estado = await vendedor.post(`/api/ventas/${id}/dte/estado`);
    expect(estado.status).toBe(200);
    expect(estado.body.dte.estado).toBe('aceptado');
  });

  it('la nota de crédito necesita el DTE del documento que corrige', async () => {
    const facturaId = await emitirInterno({ tipo: 'factura', terceroId: clienteId, lineas: [lineaApi(5000)] });
    const ncId = await emitirInterno({ tipo: 'nota_credito', terceroId: clienteId, referenciaId: facturaId, motivo: 'Anula la venta', lineas: [lineaApi(5000)] });
    const sinRef = await vendedor.post(`/api/ventas/${ncId}/dte`);
    expect(sinRef.status).toBe(409);
    expect(sinRef.body.error).toMatch(/Primero emite/);
    expect((await vendedor.post(`/api/ventas/${facturaId}/dte`)).body.dte.folioDte).toBe(2);
    const nc = await vendedor.post(`/api/ventas/${ncId}/dte`);
    expect(nc.status).toBe(201);
    expect(nc.body.dte).toMatchObject({ tipoDte: 61, folioDte: 1 });
    const xml = await vendedor.get(`/api/ventas/${ncId}/dte/xml`).buffer(true).parse(comoBuffer);
    const texto = (xml.body as Buffer).toString('latin1');
    expect(texto).toContain('<TpoDocRef>33</TpoDocRef>');
    expect(texto).toContain('<FolioRef>2</FolioRef>');
    expect(texto).toContain('<CodRef>1</CodRef>');
  });

  it('avisa qué falta del cliente y no emite cotizaciones', async () => {
    const id = await emitirInterno({ tipo: 'factura', terceroId: clienteSinGiroId, lineas: [lineaApi(1000)] });
    const r = await vendedor.post(`/api/ventas/${id}/dte`);
    expect(r.status).toBe(409);
    expect(r.body.error).toMatch(/giro del cliente/);
    const cot = await emitirInterno({ tipo: 'cotizacion', terceroId: clienteId, lineas: [lineaApi(1000)] });
    expect((await vendedor.post(`/api/ventas/${cot}/dte`)).status).toBe(400);
  });

  it('con LibreDTE guarda lo que devuelve, y deja reintentar si falla', async () => {
    const { usarClienteLibreDte } = await import('../server/services/emisionDte.ts');
    const { ErrorProveedorDte } = await import('../server/services/dte.ts');
    process.env.LIBREDTE_HASH = 'hash-de-prueba';
    let falla = true;
    const falso: ClienteDte = {
      async emitir(armar) {
        if (falla) throw new ErrorProveedorDte('LibreDTE respondió con error 500');
        const dte = armar(0);
        expect((dte.Encabezado.IdDoc as Record<string, unknown>).TipoDTE).toBe(39);
        return { folio: 501, estado: 'enviado', trackId: '123', xml: Buffer.from('<DTE/>'), pdf: Buffer.from('%PDF-1.4') };
      },
      async consultarEstado() {
        return { estado: 'aceptado', mensaje: 'EPR - Envío Procesado' };
      },
    };
    usarClienteLibreDte(() => falso);
    expect((await admin.put('/api/dte/configuracion').send({ ...config, proveedor: 'libredte' })).status).toBe(200);
    const id = await emitirInterno({ tipo: 'boleta', lineas: [lineaApi(1000)] });
    const error = await vendedor.post(`/api/ventas/${id}/dte`);
    expect(error.status).toBe(502);
    expect(error.body.error).toBe('LibreDTE respondió con error 500');
    expect((await vendedor.get(`/api/ventas/${id}`)).body.dte).toMatchObject({ estado: 'error', folioDte: null });
    falla = false;
    const r = await vendedor.post(`/api/ventas/${id}/dte`);
    expect(r.status).toBe(201);
    expect(r.body.dte).toMatchObject({ proveedor: 'libredte', ambiente: 'certificacion', folioDte: 501, estado: 'enviado', trackId: '123', tienePdf: true });
    const estado = await vendedor.post(`/api/ventas/${id}/dte/estado`);
    expect(estado.body.dte).toMatchObject({ estado: 'aceptado', mensaje: 'EPR - Envío Procesado' });
    const pdf = await vendedor.get(`/api/ventas/${id}/dte/pdf`).buffer(true).parse(comoBuffer);
    expect((pdf.body as Buffer).toString()).toBe('%PDF-1.4');

    // Una nota de crédito no puede referenciar una factura simulada desde el ambiente de pruebas.
    const facturas = await vendedor.get('/api/ventas?tipo=factura');
    const simulada = facturas.body.find((d: { estadoDte: string | null; folioDte: number | null }) => d.folioDte === 1);
    const nc = await emitirInterno({ tipo: 'nota_credito', terceroId: clienteId, referenciaId: simulada.id, motivo: 'Corrige', lineas: [lineaApi(100)] });
    const cruzada = await vendedor.post(`/api/ventas/${nc}/dte`);
    expect(cruzada.status).toBe(409);
    expect(cruzada.body.error).toMatch(/otro ambiente/);
  });
});
