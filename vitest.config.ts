import { defineConfig } from 'vitest/config';
import { fileURLToPath } from 'node:url';

export default defineConfig({
  resolve: {
    alias: { '@': fileURLToPath(new URL('./src', import.meta.url)) },
  },
  test: {
    environment: 'node',
    include: ['tests/**/*.test.ts'],
    // The PGlite (in-process Postgres) suite boots a database per file.
    testTimeout: 60_000,
    hookTimeout: 120_000,
  },
});
