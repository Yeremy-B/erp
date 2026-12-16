/** Reglas de los documentos que se suben al ERP. */

export const TAMANO_MAXIMO_MB = 10;
export const TAMANO_MAXIMO = TAMANO_MAXIMO_MB * 1024 * 1024;

export const CATEGORIAS_DOCUMENTO = [
  'general',
  'contrato',
  'liquidacion',
  'factura',
  'boleta',
  'certificado',
  'contabilidad',
  'otro',
] as const;
export type CategoriaDocumento = (typeof CATEGORIAS_DOCUMENTO)[number];

export const NOMBRE_CATEGORIA: Record<CategoriaDocumento, string> = {
  general: 'General',
  contrato: 'Contrato',
  liquidacion: 'Liquidación de sueldo',
  factura: 'Factura',
  boleta: 'Boleta',
  certificado: 'Certificado',
  contabilidad: 'Contabilidad',
  otro: 'Otro',
};

/** Extensiones permitidas y su tipo MIME. */
export const TIPOS_PERMITIDOS: Record<string, string> = {
  pdf: 'application/pdf',
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  csv: 'text/csv',
  txt: 'text/plain',
  xml: 'application/xml',
};

export const ACEPTAR_ARCHIVOS = Object.keys(TIPOS_PERMITIDOS)
  .map((e) => `.${e}`)
  .join(',');

export function extensionDe(nombre: string): string {
  const punto = nombre.lastIndexOf('.');
  return punto === -1 ? '' : nombre.slice(punto + 1).toLowerCase();
}

export function formatearTamano(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1).replace('.', ',')} MB`;
}
