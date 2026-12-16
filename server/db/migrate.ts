import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { migrate } from 'drizzle-orm/postgres-js/migrator';
import { obtenerDb, cerrarDb } from './index.ts';

const carpeta = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../drizzle');

/** Aplica las migraciones pendientes de la carpeta drizzle/. */
export async function aplicarMigraciones(): Promise<void> {
  await migrate(obtenerDb(), { migrationsFolder: carpeta });
}

// Permite correrlo a mano: npm run db:migrate
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  aplicarMigraciones()
    .then(() => console.log('Migraciones aplicadas'))
    .catch((error) => {
      console.error('No se pudieron aplicar las migraciones:', error);
      process.exitCode = 1;
    })
    .finally(cerrarDb);
}
