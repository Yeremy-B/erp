import postgres from 'postgres';
import { drizzle, type PostgresJsDatabase } from 'drizzle-orm/postgres-js';
import { env } from '../env.ts';
import * as schema from './schema.ts';

export type Db = PostgresJsDatabase<typeof schema>;

let cliente: postgres.Sql | null = null;
let instancia: Db | null = null;

/** Conexión a PostgreSQL. Se crea la primera vez que se pide. */
export function obtenerDb(): Db {
  if (instancia) return instancia;
  if (!env.DATABASE_URL) throw new Error('Falta configurar DATABASE_URL');
  // prepare: false permite usar el pooler de Supabase (modo transacción).
  cliente = postgres(env.DATABASE_URL, { prepare: false, max: 10 });
  instancia = drizzle(cliente, { schema });
  return instancia;
}

export async function cerrarDb(): Promise<void> {
  await cliente?.end();
  cliente = null;
  instancia = null;
}
