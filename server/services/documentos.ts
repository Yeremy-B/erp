import { extensionDe, TIPOS_PERMITIDOS } from '../../shared/documentos.ts';

/**
 * Revisa que el contenido del archivo corresponda a su extensión, mirando sus primeros bytes.
 * Así no basta con renombrar un archivo para subir algo que no es lo que dice ser.
 * Devuelve el tipo MIME a guardar, o null si el archivo no se acepta.
 */
export function tipoDeArchivo(nombre: string, contenido: Buffer): string | null {
  const ext = extensionDe(nombre);
  const tipo = TIPOS_PERMITIDOS[ext];
  if (!tipo || contenido.length === 0) return null;

  const empiezaCon = (...bytes: number[]) => bytes.every((b, i) => contenido[i] === b);

  switch (ext) {
    case 'pdf':
      return empiezaCon(0x25, 0x50, 0x44, 0x46) ? tipo : null; // %PDF
    case 'png':
      return empiezaCon(0x89, 0x50, 0x4e, 0x47) ? tipo : null;
    case 'jpg':
    case 'jpeg':
      return empiezaCon(0xff, 0xd8, 0xff) ? tipo : null;
    case 'docx':
    case 'xlsx':
      return empiezaCon(0x50, 0x4b, 0x03, 0x04) ? tipo : null; // ZIP
    case 'csv':
    case 'txt':
    case 'xml':
      return esTexto(contenido) ? tipo : null;
    default:
      return null;
  }
}

function esTexto(contenido: Buffer): boolean {
  const muestra = contenido.subarray(0, 4096);
  return !muestra.includes(0);
}

/** Nombre seguro para guardar y para la cabecera de descarga. */
export function limpiarNombreArchivo(nombre: string): string {
  const base = nombre.split(/[\\/]/).pop() ?? 'archivo';
  const limpio = base.replace(/[\u0000-\u001f\u007f"<>|:*?]/g, '').trim();
  return (limpio || 'archivo').slice(0, 255);
}
