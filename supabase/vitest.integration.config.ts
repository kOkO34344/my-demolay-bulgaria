import { defineConfig } from 'vitest/config';

// One file at a time, always: the files share one stack, its rate limits and its message sink (the same reason
// as in apps/member/vitest.integration.config.ts).
delete process.env.VITEST_MAX_WORKERS;

/**
 * The edge functions on a running full stack (`npm run functions:integration` with DM_SLOT set, after
 * `scripts/db-slot.sh up`, `reset` and `npm run stack:prepare`). Without a stack the files skip themselves.
 */
export default defineConfig({
  root: import.meta.dirname,
  test: {
    environment: 'node',
    include: ['functions/tests/**/*.integration.test.ts'],
    globals: false,
    fileParallelism: false,
    maxWorkers: 1,
    testTimeout: 60_000,
    hookTimeout: 60_000,
    restoreMocks: true,
    fsModuleCache: false,
  },
});
