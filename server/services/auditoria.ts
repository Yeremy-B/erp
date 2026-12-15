import { obtenerDb, type Db } from '../db/index.ts';
import { auditoria } from '../db/schema.ts';

export interface EventoAuditoria {
  empresaId?: number | null;
  usuarioId?: number | null;
  accion: string;
  entidad: string;
  entidadId?: string | number | null;
  detalle?: Record<string, unknown>;
}

/** Guarda una acción en la tabla de auditoría. Acepta una transacción para guardar junto al cambio. */
export async function registrarAuditoria(evento: EventoAuditoria, db: Pick<Db, 'insert'> = obtenerDb()) {
  await db.insert(auditoria).values({
    empresaId: evento.empresaId ?? null,
    usuarioId: evento.usuarioId ?? null,
    accion: evento.accion,
    entidad: evento.entidad,
    entidadId: evento.entidadId == null ? null : String(evento.entidadId),
    detalle: evento.detalle ?? null,
  });
}
