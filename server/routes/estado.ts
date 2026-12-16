import { Router } from 'express';
import { sql } from 'drizzle-orm';
import { variablesFaltantes } from '../env.ts';
import { obtenerDb } from '../db/index.ts';
import { usuarios } from '../db/schema.ts';
import type { EstadoSistema } from '../../shared/tipos.ts';

export const rutasEstado = Router();

/** Dice al frontend si falta configuración y si hay que crear el primer administrador. */
rutasEstado.get('/', async (_req, res) => {
  const faltan = variablesFaltantes();
  if (faltan.length > 0) {
    const estado: EstadoSistema = { configurado: false, faltan, necesitaConfiguracionInicial: false };
    return res.json(estado);
  }
  const [fila] = await obtenerDb().select({ total: sql<number>`count(*)::int` }).from(usuarios);
  const estado: EstadoSistema = {
    configurado: true,
    faltan: [],
    necesitaConfiguracionInicial: (fila?.total ?? 0) === 0,
  };
  res.json(estado);
});
