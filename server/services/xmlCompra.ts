import { XMLParser } from 'fast-xml-parser';
import { normalizarRut, validarRut } from '../../shared/rut.ts';
import { PRECIO_MAXIMO, cantidadEnMilesimas, calcularTotales } from '../../shared/ventas.ts';

/**
 * Lee el XML de una factura electrónica que llegó de un proveedor (un DTE suelto o un EnvioDTE
 * con uno solo) y lo deja listo para registrar la compra. No se guarda nada: quien registra
 * revisa los datos antes. La firma del documento no se verifica aquí.
 */

export interface LineaLeida {
  codigo: string | null;
  descripcion: string;
  cantidad: number;
  unidad: string;
  precioUnitario: number;
  descuento: number;
  exento: boolean;
}

export interface CompraLeida {
  tipoDte: number;
  folio: number;
  fecha: string;
  fechaVencimiento: string | null;
  emisor: { rut: string; razonSocial: string; giro: string | null; direccion: string | null; comuna: string | null; ciudad: string | null };
  receptorRut: string | null;
  neto: number;
  exento: number;
  iva: number;
  total: number;
  lineas: LineaLeida[];
  /** Cosas que quien registra debe revisar, en palabras simples. */
  avisos: string[];
}

export class ErrorXml extends Error {}

const TIPOS_ACEPTADOS: Record<number, string> = { 33: 'Factura electrónica', 34: 'Factura exenta electrónica' };

/** Texto del archivo según la codificación que declara (el SII usa ISO-8859-1). */
function decodificar(contenido: Buffer): string {
  const inicio = contenido.subarray(0, 200).toString('latin1');
  const declarada = /encoding=["']([^"']+)["']/i.exec(inicio)?.[1]?.toLowerCase();
  if (declarada && /8859-1|latin-?1|windows-1252/.test(declarada)) return contenido.toString('latin1');
  return contenido.toString('utf8').replace(/^﻿/, '');
}

const lector = new XMLParser({
  ignoreAttributes: true,
  removeNSPrefix: true,
  parseTagValue: false,
  trimValues: true,
  isArray: (nombre) => ['DTE', 'Detalle', 'Referencia', 'Acteco', 'DscRcgGlobal', 'ImptoReten'].includes(nombre),
});

type Arbol = Record<string, unknown>;
const comoArbol = (v: unknown): Arbol => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Arbol) : {});
const texto = (v: unknown): string | null => {
  if (v === undefined || v === null || typeof v === 'object') return null;
  const t = String(v).trim();
  return t || null;
};
const numero = (v: unknown): number | null => {
  const t = texto(v);
  if (t === null) return null;
  const n = Number(t);
  return Number.isFinite(n) ? n : null;
};
const entero = (v: unknown): number => Math.round(numero(v) ?? 0);

/** Busca los nodos Documento dentro de un DTE suelto o de un EnvioDTE. */
function documentosDe(raiz: Arbol): Arbol[] {
  const dtes = (comoArbol(comoArbol(raiz.EnvioDTE).SetDTE).DTE ?? raiz.DTE ?? []) as unknown[];
  return dtes.map((d) => comoArbol(comoArbol(d).Documento)).filter((d) => Object.keys(d).length > 0);
}

export function leerXmlCompra(contenido: Buffer): CompraLeida {
  const xml = decodificar(contenido);
  // Sin DOCTYPE: un DTE no lo usa, y así no se procesan entidades definidas en el archivo.
  if (/<!DOCTYPE|<!ENTITY/i.test(xml)) throw new ErrorXml('El archivo no es un XML de DTE válido');
  let raiz: Arbol;
  try {
    raiz = comoArbol(lector.parse(xml));
  } catch {
    throw new ErrorXml('No se pudo leer el XML');
  }
  const docs = documentosDe(raiz);
  if (docs.length === 0) throw new ErrorXml('El archivo no trae un documento tributario electrónico (DTE)');
  if (docs.length > 1) throw new ErrorXml(`El archivo trae ${docs.length} documentos. Sube el XML de una sola factura.`);
  const doc = docs[0]!;

  const enc = comoArbol(doc.Encabezado);
  const idDoc = comoArbol(enc.IdDoc);
  const emisor = comoArbol(enc.Emisor);
  const receptor = comoArbol(enc.Receptor);
  const tot = comoArbol(enc.Totales);

  const tipoDte = entero(idDoc.TipoDTE);
  if (tipoDte === 61 || tipoDte === 56) {
    throw new ErrorXml('Es una nota de crédito o débito. Por ahora se leen facturas; la nota de crédito se registra desde la factura que corrige.');
  }
  if (!TIPOS_ACEPTADOS[tipoDte]) throw new ErrorXml(`El documento es de tipo ${tipoDte || 'desconocido'}: por ahora se leen facturas (33 y 34)`);
  const folio = entero(idDoc.Folio);
  if (!(folio > 0)) throw new ErrorXml('El documento no trae folio');
  const fecha = texto(idDoc.FchEmis);
  if (!fecha || !/^\d{4}-\d{2}-\d{2}$/.test(fecha)) throw new ErrorXml('El documento no trae una fecha de emisión válida');
  const vence = texto(idDoc.FchVenc);

  const rutEmisor = texto(emisor.RUTEmisor);
  if (!rutEmisor || !validarRut(rutEmisor)) throw new ErrorXml('El RUT del emisor no es válido');
  const rutReceptor = texto(receptor.RUTRecep);

  const avisos: string[] = [];
  const detalle = ((doc.Detalle as unknown[]) ?? []).map(comoArbol);
  if (detalle.length === 0) throw new ErrorXml('El documento no trae líneas de detalle');

  const lineas: LineaLeida[] = detalle.map((d, i) => {
    const descripcion = (texto(d.NmbItem) ?? `Línea ${i + 1}`).slice(0, 300);
    const cdg = d.CdgItem;
    const primerCodigo = Array.isArray(cdg) ? comoArbol(cdg[0]) : comoArbol(cdg);
    const codigo = texto(primerCodigo.VlrCodigo)?.slice(0, 40) ?? null;
    const exento = entero(d.IndExe) === 1 || tipoDte === 34;
    const monto = entero(d.MontoItem);
    const cantidad = numero(d.QtyItem);
    const precio = numero(d.PrcItem);
    const descuento = entero(d.DescuentoMonto);
    const unidad = (texto(d.UnmdItem) ?? 'UN').slice(0, 20);
    const exacta =
      cantidad !== null &&
      cantidad > 0 &&
      cantidadEnMilesimas(cantidad) !== null &&
      precio !== null &&
      Number.isInteger(precio) &&
      precio <= PRECIO_MAXIMO &&
      Math.round(cantidad * precio) - descuento === monto;
    if (exacta) return { codigo, descripcion, cantidad: cantidad!, unidad, precioUnitario: precio!, descuento, exento };
    // Si el precio trae decimales o la cuenta no da exacta, se registra la línea por su monto.
    if (cantidad !== null && cantidad !== 1) avisos.push(`La línea ${i + 1} (${descripcion}) se registró por su monto total: el precio unitario trae decimales.`);
    return { codigo, descripcion, cantidad: 1, unidad, precioUnitario: Math.max(0, monto), descuento: 0, exento };
  });

  const neto = entero(tot.MntNeto);
  const exento = entero(tot.MntExe);
  const iva = entero(tot.IVA);
  const total = entero(tot.MntTotal);

  if ((comoArbol(doc).DscRcgGlobal as unknown[] | undefined)?.length) {
    avisos.push('El documento tiene descuentos o recargos globales: revisa las líneas para que el neto cuadre.');
  }
  if ((tot.ImptoReten as unknown[] | undefined)?.length) {
    avisos.push('El documento trae otros impuestos además del IVA. Por ahora no se registran: revisa el total.');
  }
  const calculado = calcularTotales(lineas);
  if (calculado.neto !== neto || calculado.exento !== exento) {
    avisos.push(
      `Las líneas suman ${calculado.neto} neto y ${calculado.exento} exento, y el documento dice ${neto} y ${exento}. Revisa antes de registrar.`,
    );
  }
  if (neto + exento + iva !== total) avisos.push('El total del documento no es la suma de neto, exento e IVA: puede traer otros impuestos.');

  return {
    tipoDte,
    folio,
    fecha,
    fechaVencimiento: vence && /^\d{4}-\d{2}-\d{2}$/.test(vence) ? vence : null,
    emisor: {
      rut: normalizarRut(rutEmisor),
      razonSocial: (texto(emisor.RznSoc) ?? texto(emisor.RznSocEmisor) ?? '').slice(0, 200),
      giro: (texto(emisor.GiroEmis) ?? texto(emisor.GiroEmisor))?.slice(0, 200) ?? null,
      direccion: texto(emisor.DirOrigen)?.slice(0, 200) ?? null,
      comuna: texto(emisor.CmnaOrigen)?.slice(0, 100) ?? null,
      ciudad: texto(emisor.CiudadOrigen)?.slice(0, 100) ?? null,
    },
    receptorRut: rutReceptor && validarRut(rutReceptor) ? normalizarRut(rutReceptor) : null,
    neto,
    exento,
    iva,
    total,
    lineas,
    avisos,
  };
}
