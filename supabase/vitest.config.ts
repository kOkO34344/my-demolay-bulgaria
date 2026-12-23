import path from 'node:path';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  resolve: {
    alias: {
      '@': path.resolve(import.meta.dirname, '../apps/member/src'),
    },
  },
  test: {
    environment: 'node',
    include: ['**/*.test.ts'],
    exclude: [
      'node_modules',
      'tests/**',
      'functions/**/*.deno.test.ts',
      // They need a running stack: `npm run functions:integration`.
      'functions/tests/**',
    ],
    globals: false,
    // Script tests spawn shells and Node processes (supabase/scripts-tests).
    testTimeout: 30_000,
    restoreMocks: true,
    fsModuleCache: false,
    env: { VITE_DEMO_MODE: 'true', VITE_DATA_SOURCE: 'mock', VITE_MOCK_LATENCY_MS: '0' },
  },
});
