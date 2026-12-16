import { Router } from 'express';
import { and, desc, eq, sql } from 'drizzle-orm';
import { z } from 'zod';
import { obtenerDb } from '../db/index.ts';
import { documentos, documentosContenido, usuarios } from '../db/schema.ts';
import { requireRol } from '../middleware/auth.ts';
import { registrarAuditoria } from '../services/auditoria.ts';
import { enviarArchivo, guardarDocumento, nombreDeArchivo, recibirArchivo, tipoDeArchivo } from '../services/documentos.ts';
import { idDeRuta, validar } from '../validar.ts';
import { CATEGORIAS_DOCUMENTO } from '../../shared/documentos.ts';

/**
 * Documentos de la empresa activa: subir, listar, descargar y eliminar. Los de cada trabajador
 * no aparecen aquí: se manejan en Recursos humanos y en el portal del trabajador.
 */
export const rutasDocumentos = Router();

const noEsDeTrabajador = sql`coalesce(${documentos.entidad}, '') <> 'trabajador'`;

const metadatosSchema = z.object({
  categoria: z.enum(CATEGORIAS_DOCUMENTO).default('general'),
  descripcion: z
    .string()
    .trim()
    .max(500)
    .optional()
    .transform((v) => (v ? v : null)),
  entidad: z
    .string()
    .trim()
    .max(60)
    .refine((v) => v !== 'trabajador', 'Los documentos de un trabajador se suben desde su ficha')
    .optional(),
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
  const filtros = [eq(documentos.empresaId, req.empresaId!), noEsDeTrabajador];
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

  const nombre = nombreDeArchivo(req.file);
  const tipoMime = tipoDeArchivo(nombre, req.file.buffer);
  if (!tipoMime) {
    return res.status(415).json({
      error: 'Tipo de archivo no permitido, o el contenido no corresponde a su extensión',
    });
  }

  const id = await obtenerDb().transaction((tx) =>
    guardarDocumento(tx, {
      empresaId: req.empresaId!,
      usuarioId: req.usuarioId!,
      nombre,
      tipoMime,
      contenido: req.file!.buffer,
      categoria: datos.categoria,
      descripcion: datos.descripcion,
      entidad: datos.entidad || null,
      entidadId: datos.entidadId || null,
    }),
  );

  const [fila] = await obtenerDb()
    .select(columnasLista)
    .from(documentos)
    .leftJoin(usuarios, eq(usuarios.id, documentos.subidoPor))
    .where(eq(documentos.id, id));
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
    .where(and(eq(documentos.id, id), eq(documentos.empresaId, req.empresaId!), noEsDeTrabajador));
  if (!doc) return res.status(404).json({ error: 'Documento no encontrado' });
  enviarArchivo(res, doc.nombre, doc.tipoMime, doc.contenido);
});

/** Eliminar documentos queda para administración. */
rutasDocumentos.delete('/:id', requireRol('administrador'), async (req, res) => {
  const id = idDeRuta(req.params.id);
  if (!id) return res.status(400).json({ error: 'Documento no válido' });
  const [borrado] = await obtenerDb()
    .delete(documentos)
    .where(and(eq(documentos.id, id), eq(documentos.empresaId, req.empresaId!), noEsDeTrabajador))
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
