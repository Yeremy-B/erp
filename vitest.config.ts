import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['tests/**/*.test.ts'],
    environment: 'node',
    // Las pruebas de la API comparten una base de datos, así que van una tras otra.
    fileParallelism: false,
  },
});
