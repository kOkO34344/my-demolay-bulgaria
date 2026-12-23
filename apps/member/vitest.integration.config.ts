import { readFileSync } from 'node:fs';
import path from 'node:path';
import { defineConfig } from 'vitest/config';
import { parseEnvFile, slotDir, slotFrom, toStackEnv } from './src/test/stack/env';

/**
 * Integration tests: the real adapter in Node against the local full stack (`npm run test:integration`).
 * The stack comes from .db-slots/<DM_SLOT>/stack.env (npm run stack:prepare), never from the environment.
 */
// One file at a time, always: the files share one database, and parallel files deadlock on the audit lock, exhaust
// each other's rate limits and change the rows the parity test compares. Vitest applies VITEST_MAX_WORKERS after this
// file (it overrides fileParallelism), and the heavy-check caps export it for `npm test`, so it is dropped here.
delete process.env.VITEST_MAX_WORKERS;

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
    maxWorkers: 1,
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
      // The full stack runs with the phone switch on (stack-prepare.mjs), so the app must match it.
      VITE_PHONE_VERIFICATION: 'true',
    },
  },
});
