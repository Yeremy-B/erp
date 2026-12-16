/**
 * Pruebas de la lectura del XML de facturas de proveedores. Las de la API se ejecutan solo si
 * existe TEST_DATABASE_URL, y BORRAN todos los datos de esa base.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { entrarComo, prepararApp } from './ayuda.ts';
import { ErrorXml, leerXmlCompra } from '../server/services/xmlCompra.ts';

const URL_PRUEBAS = process.env.TEST_DATABASE_URL;

function facturaXml(opciones: { tipo?: number; folio?: number; receptor?: string; detalle?: string; totales?: string; envio?: boolean } = {}) {
  const detalle =
    opciones.detalle ??
    `<Detalle><NroLinDet>1</NroLinDet><CdgItem><TpoCodigo>INT1</TpoCodigo><VlrCodigo>TOR-1</VlrCodigo></CdgItem><NmbItem>Caja de tornillos</NmbItem><QtyItem>10</QtyItem><UnmdItem>CJ</UnmdItem><PrcItem>5000</PrcItem><DescuentoMonto>1000</DescuentoMonto><MontoItem>49000</MontoItem></Detalle>
     <Detalle><NroLinDet>2</NroLinDet><IndExe>1</IndExe><NmbItem>Seguro de transporte</NmbItem><QtyItem>1</QtyItem><PrcItem>3000</PrcItem><MontoItem>3000</MontoItem></Detalle>`;
  const totales = opciones.totales ?? '<MntNeto>49000</MntNeto><MntExe>3000</MntExe><TasaIVA>19</TasaIVA><IVA>9310</IVA><MntTotal>61310</MntTotal>';
  const dte = `<DTE version="1.0"><Documento ID="F${opciones.folio ?? 812}T33">
    <Encabezado>
      <IdDoc><TipoDTE>${opciones.tipo ?? 33}</TipoDTE><Folio>${opciones.folio ?? 812}</Folio><FchEmis>2026-12-03</FchEmis><FmaPago>2</FmaPago><FchVenc>2027-01-02</FchVenc></IdDoc>
      <Emisor><RUTEmisor>77555666-8</RUTEmisor><RznSoc>Ferretería Ñandú Ltda.</RznSoc><GiroEmis>Venta de artículos de ferretería</GiroEmis><Acteco>475201</Acteco><DirOrigen>Av. Matta 123</DirOrigen><CmnaOrigen>Santiago</CmnaOrigen><CiudadOrigen>Santiago</CiudadOrigen></Emisor>
      <Receptor><RUTRecep>${opciones.receptor ?? '76111222-8'}</RUTRecep><RznSocRecep>Mi empresa</RznSocRecep></Receptor>
      <Totales>${totales}</Totales>
    </Encabezado>
    ${detalle}
  </Documento></DTE>`;
  const cuerpo = opciones.envio
    ? `<EnvioDTE xmlns="http://www.sii.cl/SiiDte" version="1.0"><SetDTE ID="SetDoc"><Caratula version="1.0"><RutEmisor>77555666-8</RutEmisor></Caratula>${dte}</SetDTE></EnvioDTE>`
    : dte;
  return Buffer.from(`<?xml version="1.0" encoding="ISO-8859-1"?>\n${cuerpo}`, 'latin1');
}

describe('lectura del XML de una factura de proveedor', () => {
  it('lee el encabezado, los totales y las líneas en ISO-8859-1', () => {
    const leida = leerXmlCompra(facturaXml());
    expect(leida).toMatchObject({
      tipoDte: 33,
      folio: 812,
      fecha: '2026-12-03',
      fechaVencimiento: '2027-01-02',
      receptorRut: '76111222-8',
      neto: 49000,
      exento: 3000,
      iva: 9310,
      total: 61310,
      avisos: [],
    });
    expect(leida.emisor).toMatchObject({ rut: '77555666-8', razonSocial: 'Ferretería Ñandú Ltda.', comuna: 'Santiago' });
    expect(leida.lineas).toEqual([
      { codigo: 'TOR-1', descripcion: 'Caja de tornillos', cantidad: 10, unidad: 'CJ', precioUnitario: 5000, descuento: 1000, exento: false },
      { codigo: null, descripcion: 'Seguro de transporte', cantidad: 1, unidad: 'UN', precioUnitario: 3000, descuento: 0, exento: true },
    ]);
  });

  it('acepta un EnvioDTE con un solo documento', () => {
    expect(leerXmlCompra(facturaXml({ envio: true })).folio).toBe(812);
  });

  it('avisa cuando una línea no cuadra y la deja como una unidad por su monto', () => {
    const detalle = '<Detalle><NroLinDet>1</NroLinDet><NmbItem>Cable</NmbItem><QtyItem>3</QtyItem><PrcItem>333.33</PrcItem><MontoItem>1000</MontoItem></Detalle>';
    const leida = leerXmlCompra(facturaXml({ detalle, totales: '<MntNeto>1000</MntNeto><IVA>190</IVA><MntTotal>1190</MntTotal>' }));
    expect(leida.lineas[0]).toMatchObject({ cantidad: 1, precioUnitario: 1000, descripcion: expect.stringContaining('Cable') });
    expect(leida.avisos.join(' ')).toMatch(/línea 1/i);
  });

  it('rechaza lo que no es una factura que se pueda registrar', () => {
    expect(() => leerXmlCompra(Buffer.from('no es xml'))).toThrow(ErrorXml);
    expect(() => leerXmlCompra(facturaXml({ tipo: 61 }))).toThrow(/nota de crédito/i);
    expect(() => leerXmlCompra(facturaXml({ tipo: 39 }))).toThrow(ErrorXml);
    const conEntidad = Buffer.from('<?xml version="1.0"?><!DOCTYPE x [<!ENTITY a "b">]><DTE/>');
    expect(() => leerXmlCompra(conEntidad)).toThrow(ErrorXml);
  });
});

describe.skipIf(!URL_PRUEBAS)('Leer XML de compras en la API', () => {
  let app: import('express').Express;
  let cerrarDb: () => Promise<void>;
  type Agente = Awaited<ReturnType<typeof entrarComo>>['agente'];
  let contador: Agente;
  let vendedor: Agente;
  let admin: Agente;

  beforeAll(async () => {
    ({ app, cerrarDb } = await prepararApp(URL_PRUEBAS!));
    const a = await entrarComo(app, { rut: '76111222-8', email: 'admin@xml.cl', rol: 'administrador' });
    admin = a.agente;
    contador = (await entrarComo(app, { rut: '', email: 'conta@xml.cl', rol: 'contabilidad', empresaId: a.empresaId })).agente;
    vendedor = (await entrarComo(app, { rut: '', email: 'ventas@xml.cl', rol: 'ventas', empresaId: a.empresaId })).agente;
  });

  afterAll(async () => {
    await cerrarDb?.();
  });

  const leer = (quien: Agente, contenido: Buffer) => quien.post('/api/compras/leer-xml').attach('archivo', contenido, 'factura.xml');

  it('devuelve los datos, busca al proveedor y avisa si ya está registrada', async () => {
    expect((await leer(vendedor, facturaXml())).status).toBe(403);

    let r = await leer(contador, facturaXml());
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({ folio: 812, total: 61310, proveedor: null, duplicadoId: null, avisos: [] });

    const proveedorId = (await admin.post('/api/terceros').send({ rut: '77555666-8', razonSocial: 'Ferretería Ñandú', esProveedor: true })).body.id;
    const compra = await contador.post('/api/compras').send({
      tipo: 'factura',
      folio: 812,
      fecha: r.body.fecha,
      terceroId: proveedorId,
      lineas: r.body.lineas,
    });
    expect(compra.status).toBe(201);
    expect(compra.body).toMatchObject({ neto: 49000, exento: 3000, iva: 9310, total: 61310 });

    r = await leer(contador, facturaXml());
    expect(r.body.proveedor).toMatchObject({ id: proveedorId, esProveedor: true });
    expect(r.body.duplicadoId).toBe(compra.body.id);
  });

  it('avisa si la factura es para otro RUT y responde 422 si el archivo no sirve', async () => {
    const r = await leer(contador, facturaXml({ folio: 900, receptor: '11111111-1' }));
    expect(r.status).toBe(200);
    expect(r.body.avisos[0]).toMatch(/otro RUT/);
    const malo = await leer(contador, Buffer.from('<hola>'));
    expect(malo.status).toBe(422);
    expect(malo.body.error).toBeTruthy();
  });
});
