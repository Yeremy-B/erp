import type { DocumentoVentaCompleto } from './ventas.ts';
import { normalizarRut, validarRut } from '../../shared/rut.ts';
import { calcularIva } from '../../shared/montos.ts';
import {
  LARGOS_DTE,
  NOMBRE_TIPO_DTE,
  RUT_SIN_RECEPTOR,
  esBoletaDte,
  type ConfiguracionDte,
  type EstadoDte,
  type TipoDte,
} from '../../shared/dte.ts';

/**
 * Arma el DTE con la estructura del formato del SII (Encabezado, Detalle y Referencia) a partir
 * de un documento de venta ya emitido en el sistema. La misma estructura sirve para el XML de la
 * simulación y para el JSON que reciben los proveedores, que usan los nombres de campo del SII.
 */

type Valor = string | number | Nodo | Nodo[] | number[] | undefined;
export interface Nodo {
  [campo: string]: Valor;
}

export interface DteSii {
  Encabezado: Nodo;
  Detalle: Nodo[];
  Referencia?: Nodo[];
}

/** Documento al que hace referencia una nota de crédito, con su emisión electrónica. */
export interface ReferenciaDte {
  tipoDte: TipoDte;
  folioDte: number;
  fecha: string;
  codigo: 1 | 3;
  razon: string;
}

/**
 * Deja un texto dentro de lo que acepta el SII: una sola línea, sin caracteres de control, solo
 * con letras que existen en ISO-8859-1 (el juego de caracteres del XML del SII) y cortado al largo.
 */
export function textoSii(texto: string | null | undefined, largo: number): string {
  const limpio = (texto ?? '')
    .normalize('NFC')
    .replace(/[\u0000-\u001f\u007f]+/g, ' ')
    .replace(/[‘’]/g, "'")
    .replace(/[“”]/g, '"')
    .replace(/[–—]/g, '-')
    .replace(/[^ -ÿ]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  return limpio.slice(0, largo).trim();
}

/** Lo que le falta al documento o a la configuración para emitirse. Vacío si está todo. */
export function requisitosDte(doc: DocumentoVentaCompleto, tipo: TipoDte, config: ConfiguracionDte): string[] {
  const faltas: string[] = [];
  const e = doc.empresa;
  if (!validarRut(e.rut)) faltas.push('El RUT de la empresa no es válido');
  if (!e.direccion.trim()) faltas.push('Falta la dirección de la empresa');
  if (!e.comuna.trim()) faltas.push('Falta la comuna de la empresa');
  if (!config.actecos.length) faltas.push('Falta el código de actividad económica de la empresa');
  const boleta = esBoletaDte(tipo);
  // En facturas y notas de crédito de facturas, el SII exige los datos del receptor.
  const exigeReceptor = !boleta && !(tipo === 61 && !doc.clienteRut);
  if (exigeReceptor) {
    if (!doc.clienteRut || !validarRut(doc.clienteRut)) faltas.push('El cliente no tiene un RUT válido');
    if (!doc.clienteRazonSocial?.trim()) faltas.push('Falta la razón social del cliente');
    if (tipo !== 61) {
      if (!doc.clienteGiro?.trim()) faltas.push('Falta el giro del cliente');
      if (!doc.clienteDireccion?.trim()) faltas.push('Falta la dirección del cliente');
      if (!doc.clienteComuna?.trim()) faltas.push('Falta la comuna del cliente');
    }
  }
  if (doc.lineas.length > 60) faltas.push('Un DTE admite hasta 60 líneas de detalle');
  if (doc.lineas.some((l) => l.monto < 0)) faltas.push('Hay líneas con monto negativo');
  return faltas;
}

/** Cantidad sin ceros de sobra: 1,500 → 1.5. */
function cantidadSii(cantidad: number): number {
  return Math.round(cantidad * 1000) / 1000;
}

/** Precio unitario con IVA para una boleta, con hasta 2 decimales. */
function conIva(monto: number): number {
  return monto + calcularIva(monto);
}

/** Líneas del detalle. En las boletas los precios van con IVA incluido, como los ve el comprador. */
function detalle(doc: DocumentoVentaCompleto, tipo: TipoDte): Nodo[] {
  const boleta = esBoletaDte(tipo);
  const lineas: Nodo[] = doc.lineas.map((l, i) => {
    const bruto = boleta && !l.exento;
    const precio = bruto ? conIva(l.precioUnitario) : l.precioUnitario;
    const descuento = bruto ? conIva(l.descuento) : l.descuento;
    const monto = bruto ? Math.round(cantidadSii(l.cantidad) * precio) - descuento : l.monto;
    const nodo: Nodo = { NroLinDet: i + 1 };
    if (l.codigo) nodo.CdgItem = { TpoCodigo: 'INT1', VlrCodigo: textoSii(l.codigo, LARGOS_DTE.codigoItem) };
    if (l.exento) nodo.IndExe = 1;
    nodo.NmbItem = textoSii(l.descripcion, LARGOS_DTE.nombreItem) || 'Item';
    nodo.QtyItem = cantidadSii(l.cantidad);
    nodo.UnmdItem = textoSii(l.unidad, LARGOS_DTE.unidad);
    nodo.PrcItem = precio;
    if (descuento > 0) nodo.DescuentoMonto = descuento;
    nodo.MontoItem = monto;
    return nodo;
  });
  if (boleta) {
    // Con el IVA línea por línea la suma puede diferir en unos pesos del total del documento.
    // La diferencia se ajusta en la línea afecta de mayor monto, para que el DTE cuadre con el
    // total que ya está en la contabilidad.
    const suma = lineas.reduce((s, l) => s + Number(l.MontoItem), 0);
    const diferencia = doc.total - suma;
    if (diferencia !== 0) {
      const afectas = lineas.filter((l) => l.IndExe !== 1);
      const mayor = afectas.sort((a, b) => Number(b.MontoItem) - Number(a.MontoItem))[0];
      if (mayor) mayor.MontoItem = Number(mayor.MontoItem) + diferencia;
    }
  }
  return lineas;
}

/** DTE completo con el folio que asigna el SII (o la simulación). */
export function armarDte(
  doc: DocumentoVentaCompleto,
  tipo: TipoDte,
  config: ConfiguracionDte,
  folio: number,
  referencia?: ReferenciaDte | null,
): DteSii {
  const e = doc.empresa;
  const boleta = esBoletaDte(tipo);

  const idDoc: Nodo = { TipoDTE: tipo, Folio: folio, FchEmis: doc.fecha };
  if (boleta) {
    // 3: venta de bienes y servicios.
    idDoc.IndServicio = 3;
  } else if (tipo !== 61) {
    // 1 contado, 2 crédito.
    const credito = !!doc.fechaVencimiento && doc.fechaVencimiento > doc.fecha;
    idDoc.FmaPago = credito ? 2 : 1;
    if (credito) idDoc.FchVenc = doc.fechaVencimiento!;
  }

  const emisor: Nodo = boleta
    ? { RUTEmisor: normalizarRut(e.rut), RznSocEmisor: textoSii(e.razonSocial, LARGOS_DTE.razonSocial), GiroEmisor: textoSii(config.giro, 80) }
    : { RUTEmisor: normalizarRut(e.rut), RznSoc: textoSii(e.razonSocial, LARGOS_DTE.razonSocial), GiroEmis: textoSii(config.giro, 80), Acteco: config.actecos };
  if (config.codigoSucursal) emisor.CdgSIISucur = config.codigoSucursal;
  emisor.DirOrigen = textoSii(e.direccion, LARGOS_DTE.direccion);
  emisor.CmnaOrigen = textoSii(e.comuna, LARGOS_DTE.comuna);
  emisor.CiudadOrigen = textoSii(e.ciudad, LARGOS_DTE.ciudad);

  const receptor: Nodo = { RUTRecep: doc.clienteRut ? normalizarRut(doc.clienteRut) : RUT_SIN_RECEPTOR };
  if (doc.clienteRazonSocial) receptor.RznSocRecep = textoSii(doc.clienteRazonSocial, LARGOS_DTE.razonSocial);
  if (!boleta && doc.clienteGiro) receptor.GiroRecep = textoSii(doc.clienteGiro, LARGOS_DTE.giroReceptor);
  if (doc.clienteDireccion) receptor.DirRecep = textoSii(doc.clienteDireccion, LARGOS_DTE.direccion);
  if (doc.clienteComuna) receptor.CmnaRecep = textoSii(doc.clienteComuna, LARGOS_DTE.comuna);
  if (doc.clienteCiudad) receptor.CiudadRecep = textoSii(doc.clienteCiudad, LARGOS_DTE.ciudad);

  const totales: Nodo = {};
  if (doc.neto > 0) totales.MntNeto = doc.neto;
  if (doc.exento > 0) totales.MntExe = doc.exento;
  if (doc.neto > 0 && !boleta) totales.TasaIVA = 19;
  if (doc.neto > 0) totales.IVA = doc.iva;
  totales.MntTotal = doc.total;

  const dte: DteSii = {
    Encabezado: { IdDoc: idDoc, Emisor: emisor, Receptor: receptor, Totales: totales },
    Detalle: detalle(doc, tipo),
  };
  if (referencia) {
    dte.Referencia = [
      {
        NroLinRef: 1,
        TpoDocRef: referencia.tipoDte,
        FolioRef: referencia.folioDte,
        FchRef: referencia.fecha,
        CodRef: referencia.codigo,
        RazonRef: textoSii(referencia.razon, LARGOS_DTE.razonReferencia) || 'Corrige montos',
      },
    ];
  }
  return dte;
}

function escaparXml(texto: string): string {
  return texto.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&apos;');
}

function nodoXml(nombre: string, valor: Valor, sangria: string): string {
  if (valor === undefined) return '';
  if (Array.isArray(valor)) return valor.map((v) => nodoXml(nombre, v as Valor, sangria)).join('');
  if (typeof valor === 'object') {
    const hijos = Object.entries(valor)
      .map(([k, v]) => nodoXml(k, v, `${sangria}  `))
      .join('');
    return `${sangria}<${nombre}>\n${hijos}${sangria}</${nombre}>\n`;
  }
  return `${sangria}<${nombre}>${escaparXml(String(valor))}</${nombre}>\n`;
}

/**
 * XML del DTE de la simulación, en ISO-8859-1 como el del SII. No lleva timbre electrónico (TED)
 * ni firma, porque esos los pone el proveedor con el certificado y los folios de la empresa: por
 * eso el archivo dice que es una simulación y no sirve ante el SII.
 */
export function xmlDteSimulado(dte: DteSii): Buffer {
  const idDoc = dte.Encabezado.IdDoc as Nodo;
  const id = `T${idDoc.TipoDTE}F${idDoc.Folio}`;
  const cuerpo = Object.entries(dte)
    .map(([k, v]) => nodoXml(k, v, '    '))
    .join('');
  const xml =
    '<?xml version="1.0" encoding="ISO-8859-1"?>\n' +
    '<!-- Simulación generada por el ERP: sin timbre electrónico ni firma, no se envió al SII y no tiene validez tributaria. -->\n' +
    '<DTE version="1.0">\n' +
    `  <Documento ID="${id}">\n${cuerpo}    <TmstFirma>${new Date().toISOString().slice(0, 19)}</TmstFirma>\n  </Documento>\n` +
    '</DTE>\n';
  return Buffer.from(xml, 'latin1');
}

// ─── Proveedores ─────────────────────────────────────────────────────────────

export interface ResultadoEmision {
  folio: number;
  estado: EstadoDte;
  trackId?: string | null;
  mensaje?: string | null;
  xml?: Buffer | null;
  pdf?: Buffer | null;
}

export interface ResultadoEstado {
  estado: EstadoDte;
  mensaje?: string | null;
}

/** Error del proveedor que se muestra tal cual a quien emite. */
export class ErrorProveedorDte extends Error {}

export interface ClienteDte {
  emitir(dte: (folio: number) => DteSii, rutEmisor: string): Promise<ResultadoEmision>;
  consultarEstado(tipo: TipoDte, folio: number, rutEmisor: string, trackId: string | null): Promise<ResultadoEstado>;
}

/**
 * Simulación: asigna el folio siguiente de la propia simulación y genera el XML sin firma.
 * Sirve para probar el flujo completo sin cuenta en un proveedor.
 */
export function clienteSimulado(siguienteFolio: () => Promise<number>): ClienteDte {
  return {
    async emitir(armar) {
      const folio = await siguienteFolio();
      const dte = armar(folio);
      return {
        folio,
        estado: 'aceptado',
        mensaje: 'Simulación: el documento no se envió al SII',
        xml: xmlDteSimulado(dte),
      };
    },
    async consultarEstado() {
      return { estado: 'aceptado', mensaje: 'Simulación: el documento no se envió al SII' };
    },
  };
}

type Fetch = typeof fetch;

/** Lee el estado de revisión del SII que entrega LibreDTE (por ejemplo "EPR - Envío Procesado"). */
export function estadoDesdeRevision(revision: string | null | undefined): EstadoDte {
  const r = (revision ?? '').toUpperCase();
  if (!r) return 'enviado';
  if (/REPAROS|\bRLV\b|\bRPR\b/.test(r)) return 'aceptado_reparos';
  if (/RECHAZ|\bRCH\b|\bRCT\b|\bRFR\b|\bRSC\b|\bRCO\b|\bRPT\b|\bRCS\b/.test(r)) return 'rechazado';
  if (/ACEPTADO|\bDOK\b|\bEPR\b|\bSOK\b|\bCRT\b|\bFOK\b|\bPRD\b/.test(r)) return 'aceptado';
  return 'enviado';
}

/**
 * LibreDTE (proveedor autorizado). Siempre en el ambiente de certificación del SII: cada llamada
 * lleva _contribuyente_certificacion=1. La empresa debe tener en LibreDTE su certificado digital y
 * los folios de pruebas cargados. El hash de la API va en la variable de entorno LIBREDTE_HASH.
 */
export function clienteLibreDte(opciones: { url: string; hash: string; fetch?: Fetch }): ClienteDte {
  const base = opciones.url.replace(/\/+$/, '');
  const hacer = opciones.fetch ?? fetch;
  const autorizacion = `Basic ${Buffer.from(`X:${opciones.hash}`).toString('base64')}`;

  async function llamar(metodo: 'GET' | 'POST', ruta: string, cuerpo?: unknown): Promise<Response> {
    const separador = ruta.includes('?') ? '&' : '?';
    let respuesta: Response;
    try {
      respuesta = await hacer(`${base}${ruta}${separador}_contribuyente_certificacion=1`, {
        method: metodo,
        headers: { Authorization: autorizacion, Accept: 'application/json', ...(cuerpo ? { 'Content-Type': 'application/json' } : {}) },
        body: cuerpo ? JSON.stringify(cuerpo) : undefined,
        signal: AbortSignal.timeout(60_000),
      });
    } catch {
      throw new ErrorProveedorDte('No se pudo conectar con LibreDTE. Intenta de nuevo en unos minutos.');
    }
    if (!respuesta.ok) {
      const texto = (await respuesta.text().catch(() => '')).replace(/^"|"$/g, '').slice(0, 400);
      if (respuesta.status === 401 || respuesta.status === 403) {
        throw new ErrorProveedorDte('LibreDTE no aceptó las credenciales. Revisa el hash de la API en el servidor.');
      }
      throw new ErrorProveedorDte(`LibreDTE respondió con error ${respuesta.status}${texto ? `: ${texto}` : ''}`);
    }
    return respuesta;
  }

  const rutSinDv = (rut: string) => Number(normalizarRut(rut).split('-')[0]);

  return {
    async emitir(armar, rutEmisor) {
      // El folio lo asigna LibreDTE con los CAF de la empresa; el 0 queda solo en el borrador.
      const dte = armar(0);
      const idDoc = { ...(dte.Encabezado.IdDoc as Nodo) };
      delete idDoc.Folio;
      const cuerpo = { ...dte, Encabezado: { ...dte.Encabezado, IdDoc: idDoc } };
      const temporal = (await (await llamar('POST', '/api/dte/documentos/emitir?normalizar=0&formato=json&links=0&email=0', cuerpo)).json()) as Record<string, unknown>;
      if (!temporal?.codigo) throw new ErrorProveedorDte('LibreDTE no devolvió el documento temporal');
      const real = (await (
        await llamar('POST', '/api/dte/documentos/generar?getXML=1&links=0&email=0&retry=10&gzip=0', {
          emisor: temporal.emisor,
          receptor: temporal.receptor,
          dte: temporal.dte,
          codigo: temporal.codigo,
        })
      ).json()) as Record<string, unknown>;
      const folio = Number(real?.folio);
      if (!Number.isSafeInteger(folio) || folio <= 0) throw new ErrorProveedorDte('LibreDTE no devolvió el folio del documento');
      const tipo = Number(real.dte ?? temporal.dte);
      const emisor = rutSinDv(rutEmisor);
      let xml: Buffer | null = typeof real.xml === 'string' ? Buffer.from(real.xml, 'base64') : null;
      let pdf: Buffer | null = null;
      // El documento ya existe en el SII: si falla la descarga de los archivos, la emisión vale igual.
      try {
        if (!xml) {
          const r = await llamar('GET', `/api/dte/dte_emitidos/xml/${tipo}/${folio}/${emisor}`);
          xml = Buffer.from(String(await r.json()), 'base64');
        }
        const r = await llamar('GET', `/api/dte/dte_emitidos/pdf/${tipo}/${folio}/${emisor}?formato=general&papelContinuo=0`);
        pdf = Buffer.from(await r.arrayBuffer());
      } catch {
        // Se pueden volver a pedir al consultar el estado.
      }
      const trackId = real.track_id != null ? String(real.track_id).slice(0, 40) : null;
      return {
        folio,
        estado: estadoDesdeRevision(typeof real.revision_estado === 'string' ? real.revision_estado : null),
        trackId,
        mensaje: typeof real.revision_detalle === 'string' ? real.revision_detalle.slice(0, 1000) : null,
        xml,
        pdf,
      };
    },
    async consultarEstado(tipo, folio, rutEmisor) {
      const emisor = rutSinDv(rutEmisor);
      const r = (await (await llamar('GET', `/api/dte/dte_emitidos/actualizar_estado/${tipo}/${folio}/${emisor}?usarWebservice=1`)).json()) as Record<string, unknown>;
      const revision = typeof r?.revision_estado === 'string' ? r.revision_estado : null;
      return {
        estado: estadoDesdeRevision(revision),
        mensaje: [revision, typeof r?.revision_detalle === 'string' ? r.revision_detalle : null].filter(Boolean).join(': ').slice(0, 1000) || null,
      };
    },
  };
}

export function nombreArchivoDte(tipo: TipoDte, folio: number, extension: 'xml' | 'pdf'): string {
  return `${NOMBRE_TIPO_DTE[tipo].toLowerCase().replace(/ /g, '-')}-${folio}.${extension}`;
}
