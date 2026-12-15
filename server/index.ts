import { env, variablesFaltantes } from './env.ts';
import { crearApp } from './app.ts';
import { aplicarMigraciones } from './db/migrate.ts';

async function iniciar() {
  const faltan = variablesFaltantes();
  if (faltan.length > 0) {
    console.warn(`⚠ Falta configurar ${faltan.join(' y ')}. Revisa el archivo .env (usa .env.example como guía).`);
  } else {
    await aplicarMigraciones();
    console.log('Base de datos al día');
  }

  crearApp().listen(env.PORT, () => {
    console.log(`Servidor del ERP en http://localhost:${env.PORT}`);
  });
}

iniciar().catch((error) => {
  console.error('No se pudo iniciar el servidor:', error);
  process.exit(1);
});
