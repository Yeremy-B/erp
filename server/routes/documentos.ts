import { Router, type NextFunction, type Request, type Response } from 'express';
import multer from 'multer';
import { and, desc, eq } from 'drizzle-orm';
import { z } from 'zod';
import { obtenerDb } from '../db/index.ts';
import { documentos, documentosContenido, usuarios } from '../db/schema.ts';
import { requireRol } from '../middleware/auth.ts';
import { registrarAuditoria } from '../services/auditoria.ts';
import { limpiarNombreArchivo, tipoDeArchivo } from '../services/documentos.ts';
import { idDeRuta, validar } from '../validar.ts';
import { CATEGORIAS_DOCUMENTO, TAMANO_MAXIMO, TAMANO_MAXIMO_MB } from '../../shared/documentos.ts';

/** Documentos de la empresa activa: subir, listar, descargar y eliminar. */
export const rutasDocumentos = Router();

const subida = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: TAMANO_MAXIMO, files: 1 },
});

function recibirArchivo(req: Request, res: Response, next: NextFunction) {
  subida.single('archivo')(req, res, (error: unknown) => {
    if (error instanceof multer.MulterError && error.code === 'LIMIT_FILE_SIZE') {
      return res.status(413).json({ error: `El archivo supera los ${TAMANO_MAXIMO_MB} MB` });
    }
    if (error) return res.status(400).json({ error: 'No se pudo leer el archivo' });
    next();
  });
}

const metadatosSchema = z.object({
  categoria: z.enum(CATEGORIAS_DOCUMENTO).default('general'),
  descripcion: z
    .string()
    .trim()
    .max(500)
    .optional()
    .transform((v) => (v ? v : null)),
  entidad: z.string().trim().max(60).optional(),
  entidadId: z.string().trim().max(60).optional(),
});

const columnasLista = {
  id: documentos.id,
  nombre: documentos.nombre,
  tipoMime: documentos.tipoMime,
  tamano: documentos.tamano,
  categoria: documentos.categoria,
  descripcion: documentos.descripcion,
  entidad: documentos.entidad,
  entidadId: documentos.entidadId,
  subidoEn: documentos.subidoEn,
  subidoPor: usuarios.nombre,
};

rutasDocumentos.get('/', async (req, res) => {
  const filtros = [eq(documentos.empresaId, req.empresaId!)];
  if (typeof req.query.categoria === 'string' && req.query.categoria) {
    filtros.push(eq(documentos.categoria, req.query.categoria));
  }
  if (typeof req.query.entidad === 'string' && typeof req.query.entidadId === 'string') {
    filtros.push(eq(documentos.entidad, req.query.entidad), eq(documentos.entidadId, req.query.entidadId));
  }
  const lista = await obtenerDb()
    .select(columnasLista)
    .from(documentos)
    .leftJoin(usuarios, eq(usuarios.id, documentos.subidoPor))
    .where(and(...filtros))
    .orderBy(desc(documentos.subidoEn), desc(documentos.id))
    .limit(500);
  res.json(lista);
});

rutasDocumentos.post('/', recibirArchivo, async (req, res) => {
  if (!req.file) return res.status(400).json({ error: 'Adjunta un archivo' });
  const datos = validar(metadatosSchema, req.body ?? {}, res);
  if (!datos) return;

  // multer entrega el nombre en latin1; se pasa a UTF-8 para respetar tildes y eñes.
  const nombre = limpiarNombreArchivo(Buffer.from(req.file.originalname, 'latin1').toString('utf8'));
  const tipoMime = tipoDeArchivo(nombre, req.file.buffer);
  if (!tipoMime) {
    return res.status(415).json({
      error: 'Tipo de archivo no permitido, o el contenido no corresponde a su extensión',
    });
  }

  const documento = await obtenerDb().transaction(async (tx) => {
    const [doc] = await tx
      .insert(documentos)
      .values({
        empresaId: req.empresaId!,
        nombre,
        tipoMime,
        tamano: req.file!.size,
        categoria: datos.categoria,
        descripcion: datos.descripcion,
        entidad: datos.entidad || null,
        entidadId: datos.entidadId || null,
        subidoPor: req.usuarioId!,
      })
      .returning({ id: documentos.id });
    if (!doc) throw new Error('No se pudo guardar el documento');
    await tx.insert(documentosContenido).values({ documentoId: doc.id, contenido: req.file!.buffer });
    await registrarAuditoria(
      {
        empresaId: req.empresaId,
        usuarioId: req.usuarioId,
        accion: 'subir',
        entidad: 'documento',
        entidadId: doc.id,
        detalle: { nombre, categoria: datos.categoria, tamano: req.file!.size },
      },
      tx,
    );
    return doc;
  });

  const [fila] = await obtenerDb()
    .select(columnasLista)
    .from(documentos)
    .leftJoin(usuarios, eq(usuarios.id, documentos.subidoPor))
    .where(eq(documentos.id, documento.id));
  res.status(201).json(fila);
});

/** Descarga. Siempre como adjunto, para que el navegador no ejecute nada del archivo. */
rutasDocumentos.get('/:id/descargar', async (req, res) => {
  const id = idDeRuta(req.params.id);
  if (!id) return res.status(400).json({ error: 'Documento no válido' });
  const [doc] = await obtenerDb()
    .select({
      nombre: documentos.nombre,
      tipoMime: documentos.tipoMime,
      contenido: documentosContenido.contenido,
    })
    .from(documentos)
    .innerJoin(documentosContenido, eq(documentosContenido.documentoId, documentos.id))
    .where(and(eq(documentos.id, id), eq(documentos.empresaId, req.empresaId!)));
  if (!doc) return res.status(404).json({ error: 'Documento no encontrado' });

  res.setHeader('Content-Type', doc.tipoMime);
  res.setHeader('Content-Length', String(doc.contenido.length));
  res.attachment(doc.nombre);
  res.setHeader('Cache-Control', 'private, no-store');
  res.send(doc.contenido);
});

/** Eliminar documentos queda para administración. */
rutasDocumentos.delete('/:id', requireRol('administrador'), async (req, res) => {
  const id = idDeRuta(req.params.id);
  if (!id) return res.status(400).json({ error: 'Documento no válido' });
  const [borrado] = await obtenerDb()
    .delete(documentos)
    .where(and(eq(documentos.id, id), eq(documentos.empresaId, req.empresaId!)))
    .returning({ id: documentos.id, nombre: documentos.nombre });
  if (!borrado) return res.status(404).json({ error: 'Documento no encontrado' });
  await registrarAuditoria({
    empresaId: req.empresaId,
    usuarioId: req.usuarioId,
    accion: 'eliminar',
    entidad: 'documento',
    entidadId: borrado.id,
    detalle: { nombre: borrado.nombre },
  });
  res.status(204).end();
});
