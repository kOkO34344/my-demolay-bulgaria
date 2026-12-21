import { readFileSync } from 'node:fs';
import path from 'node:path';
import { defineConfig } from 'vitest/config';
import { parseEnvFile, slotDir, slotFrom, toStackEnv } from './src/test/stack/env';

/**
 * Integration tests: the real adapter in Node against the local full stack (`npm run test:integration`).
 * The stack comes from .db-slots/<DM_SLOT>/stack.env (npm run stack:prepare), never from the environment.
 */
const dir = slotDir(slotFrom());
const stack = toStackEnv(parseEnvFile(readFileSync(path.join(dir, 'stack.env'), 'utf8')));

export default defineConfig({
  resolve: {
    alias: {
      '@': path.resolve(import.meta.dirname, 'src'),
      '@db': path.resolve(import.meta.dirname, '../../supabase'),
    },
  },
  test: {
    environment: 'node',
    globals: false,
    include: ['src/**/*.integration.test.ts'],
    fileParallelism: false,
    passWithNoTests: true,
    testTimeout: 30_000,
    hookTimeout: 30_000,
    restoreMocks: true,
    fsModuleCache: false,
    env: {
      ...stack,
      DM_SLOT: String(slotFrom()),
      VITE_DATA_SOURCE: 'supabase',
      VITE_DEMO_MODE: 'false',
    },
  },
});
