import path from 'node:path';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vitest/config';

/**
 * Unit + component tests (jsdom). Playwright E2E specs in `e2e/` are excluded.
 * Mock latency is forced to 0 and demo mode on, so tests are fast and deterministic.
 */
export default defineConfig({
  plugins: [react()],
  resolve: {
    alias: {
      '@': path.resolve(import.meta.dirname, 'src'),
      '@db': path.resolve(import.meta.dirname, '../../supabase'),
    },
  },
  test: {
    environment: 'jsdom',
    globals: false,
    setupFiles: ['./src/test/setup.ts'],
    // The sysadmin import scripts (scripts/people-import, M2d.3; scripts/events-import, scripts/production-bootstrap) keep their tests next to their code.
    include: [
      'src/**/*.{test,spec}.{ts,tsx}',
      '../../scripts/people-import/**/*.test.ts',
      '../../scripts/events-import/**/*.test.ts',
      '../../scripts/library-import/**/*.test.ts',
      '../../scripts/production-bootstrap/**/*.test.ts',
    ],
    // Integration tests need a running stack: `npm run test:integration` (vitest.integration.config.ts).
    exclude: [
      'node_modules',
      'dist',
      'dev-dist',
      'e2e/**',
      'e2e-db/**',
      '**/*.integration.test.ts',
    ],
    css: false,
    restoreMocks: true,
    // Room for several waits of up to four seconds (src/test/setup.ts) before the test itself is stopped.
    testTimeout: 20_000,
    // SHELL: Vitest 5's persistent transform cache keeps stale `import.meta.glob` results, so i18n
    // fragments added after the first run (src/i18n/resources.ts) were invisible to tests.
    fsModuleCache: false,
    env: {
      VITE_MOCK_LATENCY_MS: '0',
      VITE_DEMO_MODE: 'true',
      VITE_DATA_SOURCE: 'mock',
      // The suites below cover SMS verification; the email-only behaviour has its own tests.
      VITE_PHONE_VERIFICATION: 'true',
    },
    coverage: {
      provider: 'v8',
      reporter: ['text', 'html'],
      include: ['src/**/*.{ts,tsx}'],
      exclude: ['src/**/*.test.{ts,tsx}', 'src/test/**', 'src/components/ui/**', 'src/**/*.d.ts'],
    },
  },
});
