import 'dotenv/config';

/** Variables de entorno. Nunca se escriben claves en el código: van en .env o en el hosting. */
export const env = {
  DATABASE_URL: process.env.DATABASE_URL ?? '',
  JWT_SECRET: process.env.JWT_SECRET ?? '',
  PORT: Number(process.env.PORT ?? 3000),
  produccion: process.env.NODE_ENV === 'production',
};

/** Nombres de las variables obligatorias que faltan. */
export function variablesFaltantes(): string[] {
  const faltan: string[] = [];
  if (!env.DATABASE_URL) faltan.push('DATABASE_URL');
  if (!env.JWT_SECRET) faltan.push('JWT_SECRET');
  return faltan;
}
