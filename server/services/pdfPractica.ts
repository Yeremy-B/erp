import { esPeticionDePractica } from './contexto.ts';

const ROJO = '#b91c1c';

/**
 * Si la petición es de una empresa de práctica, marca cada página del PDF con una marca de agua
 * y una línea al pie: "Documento de práctica, sin validez tributaria ni legal".
 * Se llama apenas se crea el documento, antes de escribir el contenido.
 */
export function marcarSiEsPractica(pdf: PDFKit.PDFDocument): void {
  if (!esPeticionDePractica()) return;
  const dibujar = () => {
    const doc = pdf as PDFKit.PDFDocument & { _font?: { name: string }; _fontSize?: number };
    const { x, y } = pdf;
    const fuente = doc._font?.name;
    const tamano = doc._fontSize;
    const margenInferior = pdf.page.margins.bottom;
    // Sin margen inferior mientras se dibuja, para que el pie no provoque una página nueva.
    pdf.page.margins.bottom = 0;

    pdf.save();
    pdf.rotate(-35, { origin: [pdf.page.width / 2, pdf.page.height / 2] });
    pdf
      .fillColor(ROJO)
      .fillOpacity(0.1)
      .font('Helvetica-Bold')
      .fontSize(50)
      .text('DOCUMENTO DE PRÁCTICA', 0, pdf.page.height / 2 - 25, { width: pdf.page.width, align: 'center', lineBreak: false });
    pdf.restore();

    pdf.save();
    pdf
      .fillColor(ROJO)
      .fillOpacity(1)
      .font('Helvetica-Bold')
      .fontSize(8)
      .text('DOCUMENTO DE PRÁCTICA · Sin validez tributaria ni legal · Empresa y datos ficticios', 0, pdf.page.height - 24, {
        width: pdf.page.width,
        align: 'center',
        lineBreak: false,
      });
    pdf.restore();

    pdf.page.margins.bottom = margenInferior;
    if (fuente) pdf.font(fuente);
    if (tamano) pdf.fontSize(tamano);
    pdf.x = x;
    pdf.y = y;
  };
  dibujar();
  pdf.on('pageAdded', dibujar);
}
