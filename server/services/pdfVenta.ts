import PDFDocument from 'pdfkit';
import { marcarSiEsPractica } from './pdfPractica.ts';
import type { DocumentoVentaCompleto } from './ventas.ts';
import { formatearRut } from '../../shared/rut.ts';
import { formatearCantidad, formatearDia, formatearPesos } from '../../shared/formato.ts';
import { NOMBRE_DOCUMENTO_VENTA } from '../../shared/ventas.ts';
import { ESTADOS_VIGENTES, NOMBRE_TIPO_DTE, type TipoDte } from '../../shared/dte.ts';

const AZUL = '#0c4a6e';
const GRIS = '#475569';
const BORDE = '#cbd5e1';

/**
 * PDF de un documento de venta, en tamaño carta. Sigue el orden de una factura chilena:
 * emisor a la izquierda, recuadro con RUT, tipo y folio a la derecha, receptor, detalle y totales.
 * Si el documento se emitió electrónicamente, el recuadro muestra el tipo y el folio del DTE; si
 * no, lleva la leyenda de documento interno. Mientras se trabaje en pruebas, ninguno tiene validez.
 */
export function pdfDocumentoVenta(doc: DocumentoVentaCompleto): Promise<Buffer> {
  const pdf = new PDFDocument({
    size: 'LETTER',
    margins: { top: 40, bottom: 50, left: 40, right: 40 },
    info: {
      Title: `${doc.nombreTipo} N° ${doc.folio}`,
      Author: doc.empresa.razonSocial,
      Creator: 'ERP',
    },
  });
  const partes: Buffer[] = [];
  pdf.on('data', (c: Buffer) => partes.push(c));
  marcarSiEsPractica(pdf);
  const listo = new Promise<Buffer>((resolve, reject) => {
    pdf.on('end', () => resolve(Buffer.concat(partes)));
    pdf.on('error', reject);
  });

  const izq = pdf.page.margins.left;
  const ancho = pdf.page.width - izq - pdf.page.margins.right;
  const derecha = izq + ancho;

  // ── Encabezado: emisor y recuadro ────────────────────────────────────────
  const anchoRecuadro = 190;
  const xRecuadro = derecha - anchoRecuadro;
  pdf.fillColor(AZUL).font('Helvetica-Bold').fontSize(14).text(doc.empresa.razonSocial, izq, 40, { width: xRecuadro - izq - 15 });
  pdf.fillColor(GRIS).font('Helvetica').fontSize(9);
  pdf.text(`Giro: ${doc.empresa.giro}`, { width: xRecuadro - izq - 15 });
  pdf.text(`${doc.empresa.direccion}, ${doc.empresa.comuna}, ${doc.empresa.ciudad}`, { width: xRecuadro - izq - 15 });
  const contacto = [doc.empresa.telefono, doc.empresa.email].filter(Boolean).join(' · ');
  if (contacto) pdf.text(contacto, { width: xRecuadro - izq - 15 });
  const finEmisor = pdf.y;

  pdf.lineWidth(1.5).strokeColor(AZUL).rect(xRecuadro, 40, anchoRecuadro, 72).stroke();
  pdf.fillColor(AZUL).font('Helvetica-Bold').fontSize(11);
  pdf.text(`R.U.T.: ${formatearRut(doc.empresa.rut)}`, xRecuadro, 50, { width: anchoRecuadro, align: 'center' });
  const dte = doc.dte && doc.dte.folioDte && ESTADOS_VIGENTES.includes(doc.dte.estado) ? doc.dte : null;
  if (dte) {
    pdf.fontSize(10).text(NOMBRE_TIPO_DTE[dte.tipoDte as TipoDte].toUpperCase(), xRecuadro + 6, 66, { width: anchoRecuadro - 12, align: 'center' });
    pdf.fontSize(11).text(`N° ${dte.folioDte}`, xRecuadro, 92, { width: anchoRecuadro, align: 'center' });
  } else {
    pdf.fontSize(12).text(NOMBRE_DOCUMENTO_VENTA[doc.tipo].toUpperCase(), xRecuadro, 68, { width: anchoRecuadro, align: 'center' });
    pdf.fontSize(11).text(`N° ${doc.folio}`, xRecuadro, 88, { width: anchoRecuadro, align: 'center' });
  }

  let y = Math.max(finEmisor, 112) + 10;
  if (doc.tipo !== 'cotizacion') {
    const leyenda = !dte
      ? 'DOCUMENTO INTERNO SIN VALIDEZ TRIBUTARIA (no emitido ante el SII)'
      : dte.ambiente === 'simulacion'
        ? `SIMULACIÓN DE DTE: NO SE ENVIÓ AL SII, SIN VALIDEZ TRIBUTARIA (folio interno ${doc.folio})`
        : `DTE EMITIDO EN EL AMBIENTE DE PRUEBAS DEL SII, SIN VALIDEZ TRIBUTARIA (folio interno ${doc.folio})`;
    pdf.fillColor('#b91c1c').font('Helvetica-Bold').fontSize(8);
    pdf.text(leyenda, izq, y, { width: ancho, align: 'right' });
    y = pdf.y + 4;
  }
  if (doc.estado === 'anulado') {
    pdf.fillColor('#b91c1c').font('Helvetica-Bold').fontSize(12).text('ANULADO', izq, y, { width: ancho, align: 'right' });
    y = pdf.y + 4;
  }

  // ── Receptor ─────────────────────────────────────────────────────────────
  const filasCliente: [string, string][] = [];
  filasCliente.push(['Fecha', formatearDia(doc.fecha)]);
  if (doc.fechaVencimiento) filasCliente.push([doc.tipo === 'cotizacion' ? 'Válida hasta' : 'Vencimiento', formatearDia(doc.fechaVencimiento)]);
  if (doc.clienteRazonSocial) {
    filasCliente.push(['Señor(es)', doc.clienteRazonSocial]);
    if (doc.clienteRut) filasCliente.push(['R.U.T.', formatearRut(doc.clienteRut)]);
    if (doc.clienteGiro) filasCliente.push(['Giro', doc.clienteGiro]);
    const dir = [doc.clienteDireccion, doc.clienteComuna, doc.clienteCiudad].filter(Boolean).join(', ');
    if (dir) filasCliente.push(['Dirección', dir]);
  }
  const altoCliente = filasCliente.length * 14 + 12;
  pdf.lineWidth(0.75).strokeColor(BORDE).rect(izq, y, ancho, altoCliente).stroke();
  let yc = y + 7;
  for (const [etiqueta, valor] of filasCliente) {
    pdf.fillColor(GRIS).font('Helvetica-Bold').fontSize(9).text(etiqueta, izq + 8, yc, { width: 80 });
    pdf.fillColor('black').font('Helvetica').text(valor, izq + 90, yc, { width: ancho - 100, lineBreak: false, ellipsis: true });
    yc += 14;
  }
  y += altoCliente + 12;

  // ── Detalle ──────────────────────────────────────────────────────────────
  const cols = [
    { titulo: 'Código', ancho: 60, alinear: 'left' as const },
    { titulo: 'Descripción', ancho: ancho - 60 - 55 - 40 - 75 - 60 - 80, alinear: 'left' as const },
    { titulo: 'Cantidad', ancho: 55, alinear: 'right' as const },
    { titulo: 'Unidad', ancho: 40, alinear: 'left' as const },
    { titulo: 'Precio unit.', ancho: 75, alinear: 'right' as const },
    { titulo: 'Descuento', ancho: 60, alinear: 'right' as const },
    { titulo: 'Valor', ancho: 80, alinear: 'right' as const },
  ];
  const encabezado = (yy: number) => {
    pdf.rect(izq, yy, ancho, 18).fill('#e2e8f0');
    let x = izq;
    pdf.fillColor(AZUL).font('Helvetica-Bold').fontSize(8.5);
    for (const c of cols) {
      pdf.text(c.titulo, x + 4, yy + 5, { width: c.ancho - 8, align: c.alinear });
      x += c.ancho;
    }
    return yy + 22;
  };
  y = encabezado(y);
  const limite = pdf.page.height - pdf.page.margins.bottom - 140;

  pdf.font('Helvetica').fontSize(8.5).fillColor('black');
  for (const l of doc.lineas) {
    const descripcion = l.exento ? `${l.descripcion} (exento)` : l.descripcion;
    const alto = Math.max(pdf.heightOfString(descripcion, { width: cols[1]!.ancho - 8 }), 10) + 6;
    if (y + alto > limite) {
      pdf.addPage();
      y = encabezado(pdf.page.margins.top);
      pdf.font('Helvetica').fontSize(8.5).fillColor('black');
    }
    const valores = [
      l.codigo ?? '',
      descripcion,
      formatearCantidad(l.cantidad),
      l.unidad,
      formatearPesos(l.precioUnitario),
      l.descuento ? formatearPesos(l.descuento) : '',
      formatearPesos(l.monto),
    ];
    let x = izq;
    cols.forEach((c, i) => {
      pdf.text(valores[i]!, x + 4, y, { width: c.ancho - 8, align: c.alinear });
      x += c.ancho;
    });
    y += alto;
    pdf.moveTo(izq, y - 3).lineTo(derecha, y - 3).lineWidth(0.5).strokeColor('#e2e8f0').stroke();
  }

  // ── Referencia, observaciones y totales ──────────────────────────────────
  if (y > limite) {
    pdf.addPage();
    y = pdf.page.margins.top;
  }
  y += 8;
  const anchoTotales = 210;
  const xTotales = derecha - anchoTotales;
  const textoIzq: string[] = [];
  if (doc.referencia) {
    textoIzq.push(
      `Referencia: ${NOMBRE_DOCUMENTO_VENTA[doc.referencia.tipo]} N° ${doc.referencia.folio} del ${formatearDia(doc.referencia.fecha)}`,
    );
  }
  if (doc.motivo) textoIzq.push(`Motivo: ${doc.motivo}`);
  if (doc.observaciones) textoIzq.push(`Observaciones: ${doc.observaciones}`);
  pdf.fillColor(GRIS).font('Helvetica').fontSize(8.5);
  let yi = y;
  for (const t of textoIzq) {
    pdf.text(t, izq, yi, { width: xTotales - izq - 15 });
    yi = pdf.y + 3;
  }

  const filasTotales: [string, number, boolean][] = [];
  if (doc.neto) filasTotales.push(['Monto neto', doc.neto, false]);
  if (doc.exento) filasTotales.push(['Monto exento', doc.exento, false]);
  filasTotales.push(['IVA 19 %', doc.iva, false]);
  filasTotales.push(['Total', doc.total, true]);
  let yt = y;
  for (const [etiqueta, monto, fuerte] of filasTotales) {
    pdf.font(fuerte ? 'Helvetica-Bold' : 'Helvetica').fontSize(fuerte ? 11 : 9).fillColor(fuerte ? AZUL : 'black');
    pdf.text(etiqueta, xTotales, yt, { width: 100 });
    pdf.text(formatearPesos(monto), xTotales + 100, yt, { width: anchoTotales - 100, align: 'right' });
    yt += fuerte ? 18 : 14;
  }
  pdf.moveTo(xTotales, yt - 22).lineTo(derecha, yt - 22).lineWidth(0.75).strokeColor(BORDE).stroke();

  pdf.end();
  return listo;
}
