import type { NextFunction, Request, Response } from 'express';
import multer from 'multer';
import { and, eq } from 'drizzle-orm';
import type { Db } from '../db/index.ts';
import { documentos, documentosContenido } from '../db/schema.ts';
import { registrarAuditoria } from './auditoria.ts';
import { extensionDe, TAMANO_MAXIMO, TAMANO_MAXIMO_MB, TIPOS_PERMITIDOS } from '../../shared/documentos.ts';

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

const subida = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: TAMANO_MAXIMO, files: 1 },
});

/** Recibe un archivo en el campo "archivo" del formulario, con el límite de tamaño. */
export function recibirArchivo(req: Request, res: Response, next: NextFunction) {
  subida.single('archivo')(req, res, (error: unknown) => {
    if (error instanceof multer.MulterError && error.code === 'LIMIT_FILE_SIZE') {
      return res.status(413).json({ error: `El archivo supera los ${TAMANO_MAXIMO_MB} MB` });
    }
    if (error) return res.status(400).json({ error: 'No se pudo leer el archivo' });
    next();
  });
}

/** Nombre del archivo recibido: multer lo entrega en latin1 y se pasa a UTF-8 para respetar tildes y eñes. */
export function nombreDeArchivo(archivo: Express.Multer.File): string {
  return limpiarNombreArchivo(Buffer.from(archivo.originalname, 'latin1').toString('utf8'));
}

interface DocumentoNuevo {
  empresaId: number;
  usuarioId: number | null;
  nombre: string;
  tipoMime: string;
  contenido: Buffer;
  categoria: string;
  descripcion?: string | null;
  entidad?: string | null;
  entidadId?: string | null;
}

type Tx = Parameters<Parameters<Db['transaction']>[0]>[0];

/** Guarda un documento con su contenido y deja la subida en la auditoría. */
export async function guardarDocumento(tx: Tx, d: DocumentoNuevo): Promise<number> {
  const [doc] = await tx
    .insert(documentos)
    .values({
      empresaId: d.empresaId,
      nombre: d.nombre,
      tipoMime: d.tipoMime,
      tamano: d.contenido.length,
      categoria: d.categoria,
      descripcion: d.descripcion ?? null,
      entidad: d.entidad ?? null,
      entidadId: d.entidadId ?? null,
      subidoPor: d.usuarioId,
    })
    .returning({ id: documentos.id });
  if (!doc) throw new Error('No se pudo guardar el documento');
  await tx.insert(documentosContenido).values({ documentoId: doc.id, contenido: d.contenido });
  await registrarAuditoria(
    {
      empresaId: d.empresaId,
      usuarioId: d.usuarioId,
      accion: 'subir',
      entidad: 'documento',
      entidadId: doc.id,
      detalle: { nombre: d.nombre, categoria: d.categoria, tamano: d.contenido.length, ...(d.entidad ? { de: d.entidad, id: d.entidadId } : {}) },
    },
    tx,
  );
  return doc.id;
}

/**
 * Descarga un documento de la empresa que pertenece a la entidad indicada (o a ninguna, con null).
 * Siempre como adjunto, para que el navegador no ejecute nada del archivo.
 */
export async function enviarDocumento(db: Db, res: Response, empresaId: number, id: number, entidad: { entidad: string; entidadId: string }) {
  const [doc] = await db
    .select({ nombre: documentos.nombre, tipoMime: documentos.tipoMime, contenido: documentosContenido.contenido })
    .from(documentos)
    .innerJoin(documentosContenido, eq(documentosContenido.documentoId, documentos.id))
    .where(
      and(
        eq(documentos.id, id),
        eq(documentos.empresaId, empresaId),
        eq(documentos.entidad, entidad.entidad),
        eq(documentos.entidadId, entidad.entidadId),
      ),
    );
  if (!doc) return res.status(404).json({ error: 'Documento no encontrado' });
  enviarArchivo(res, doc.nombre, doc.tipoMime, doc.contenido);
}

export function enviarArchivo(res: Response, nombre: string, tipoMime: string, contenido: Buffer) {
  res.setHeader('Content-Type', tipoMime);
  res.setHeader('Content-Length', String(contenido.length));
  res.attachment(nombre);
  res.setHeader('Cache-Control', 'private, no-store');
  res.send(contenido);
}
