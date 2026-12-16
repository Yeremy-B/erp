import path from 'node:path';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import express, { type NextFunction, type Request, type Response } from 'express';
import cookieParser from 'cookie-parser';
import helmet from 'helmet';
import { rateLimit } from 'express-rate-limit';
import { variablesFaltantes } from './env.ts';
import { requireAuth, requireEmpresa, requireRol } from './middleware/auth.ts';
import { ROLES_INTERNOS, ROLES_RRHH } from '../shared/roles.ts';
import { rutasRrhh } from './routes/rrhh.ts';
import { rutasPortal } from './routes/portal.ts';
import { rutasRemuneraciones } from './routes/remuneraciones.ts';
import { rutasEstado } from './routes/estado.ts';
import { rutasAuth } from './routes/auth.ts';
import { rutasEmpresa } from './routes/empresa.ts';
import { rutasUsuarios } from './routes/usuarios.ts';
import { rutasDocumentos } from './routes/documentos.ts';
import { rutasCuentas } from './routes/cuentas.ts';
import { rutasTerceros } from './routes/terceros.ts';
import { rutasProductos } from './routes/productos.ts';
import { rutasVentas } from './routes/ventas.ts';
import { rutasDte } from './routes/dte.ts';
import { rutasInventario } from './routes/inventario.ts';
import { rutasCompras } from './routes/compras.ts';
import { rutasContabilidad } from './routes/contabilidad.ts';
import { rutasReportes } from './routes/reportes.ts';
import { rutasPractica } from './routes/practica.ts';

const carpetaCliente = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../dist/client');

export interface OpcionesApp {
  /** Límite de intentos de inicio de sesión por IP cada 15 minutos. */
  intentosLogin?: number;
}

export function crearApp(opciones: OpcionesApp = {}) {
  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', 1);
  app.use(helmet());
  app.use(express.json({ limit: '100kb' }));
  app.use(cookieParser());

  app.use('/api/estado', rutasEstado);

  // Sin variables de entorno, la API responde un aviso claro en vez de caerse.
  app.use('/api', (_req, res, next) => {
    const faltan = variablesFaltantes();
    if (faltan.length > 0) {
      return res.status(503).json({ error: `Falta configurar ${faltan.join(' y ')}` });
    }
    next();
  });

  const limiteLogin = rateLimit({
    windowMs: 15 * 60 * 1000,
    limit: opciones.intentosLogin ?? 20,
    standardHeaders: 'draft-8',
    legacyHeaders: false,
    message: { error: 'Demasiados intentos. Espera unos minutos y vuelve a probar.' },
  });
  app.use('/api/auth/login', limiteLogin);
  app.use('/api/auth/configuracion-inicial', limiteLogin);
  app.use('/api/auth', rutasAuth);

  // Todo lo que sigue exige sesión y empresa activa. El rol trabajador solo entra a su portal.
  const interno = requireRol(...ROLES_INTERNOS);
  app.use('/api/empresa', requireAuth, requireEmpresa, interno, rutasEmpresa);
  app.use('/api/usuarios', requireAuth, requireEmpresa, interno, rutasUsuarios);
  app.use('/api/documentos', requireAuth, requireEmpresa, interno, rutasDocumentos);
  app.use('/api/cuentas', requireAuth, requireEmpresa, interno, rutasCuentas);
  app.use('/api/terceros', requireAuth, requireEmpresa, interno, rutasTerceros);
  app.use('/api/productos', requireAuth, requireEmpresa, interno, rutasProductos);
  app.use('/api/ventas', requireAuth, requireEmpresa, interno, rutasVentas);
  app.use('/api/dte', requireAuth, requireEmpresa, interno, rutasDte);
  app.use('/api/inventario', requireAuth, requireEmpresa, interno, rutasInventario);
  app.use('/api/compras', requireAuth, requireEmpresa, interno, rutasCompras);
  app.use('/api/contabilidad', requireAuth, requireEmpresa, requireRol('administrador', 'contabilidad'), rutasContabilidad);
  app.use('/api/reportes', requireAuth, requireEmpresa, interno, rutasReportes);
  app.use('/api/rrhh', requireAuth, requireEmpresa, requireRol(...ROLES_RRHH), rutasRrhh);
  app.use('/api/remuneraciones', requireAuth, requireEmpresa, requireRol(...ROLES_RRHH), rutasRemuneraciones);
  app.use('/api/portal', requireAuth, requireEmpresa, rutasPortal);
  app.use('/api/practica', requireAuth, rutasPractica);

  app.use('/api', (_req, res) => res.status(404).json({ error: 'Ruta no encontrada' }));

  // En producción, Express también sirve el frontend ya compilado.
  if (fs.existsSync(carpetaCliente)) {
    app.use(express.static(carpetaCliente, { index: false }));
    app.get(/^(?!\/api).*/, (_req, res) => res.sendFile(path.join(carpetaCliente, 'index.html')));
  }

  app.use((error: unknown, _req: Request, res: Response, _next: NextFunction) => {
    if (error instanceof SyntaxError && 'body' in error) {
      return res.status(400).json({ error: 'El cuerpo de la petición no es JSON válido' });
    }
    console.error(error);
    res.status(500).json({ error: 'Ocurrió un error en el servidor' });
  });

  return app;
}
