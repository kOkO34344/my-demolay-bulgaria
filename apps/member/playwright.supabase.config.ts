import { defineConfig, devices } from '@playwright/test';
import { slotFrom, slotDir, parseEnvFile, toStackEnv } from './src/test/stack/env';
import { readFileSync } from 'node:fs';
import path from 'node:path';

/**
 * End-to-end tests against the local full Supabase stack (M4a). Chromium only.
 *   export DM_SLOT=9 DM_STACK=full
 *   scripts/db-slot.sh up && scripts/db-slot.sh reset && npm run stack:prepare
 *   npm run test:e2e:db -- --workers=2
 * The preview serves a production build on port 5000 + slot with VITE_DATA_SOURCE=supabase. Only the URL and the
 * anon (publishable) key reach the build; the service key stays in Node (setup and teardown helpers).
 * The build and the results have their own folders, so this suite and the mock suite can run at the same
 * time in one checkout (a second build in `dist` would replace the files under the running preview).
 */
const slot = slotFrom();
const stack = toStackEnv(parseEnvFile(readFileSync(path.join(slotDir(slot), 'stack.env'), 'utf8')));
const PORT = 5000 + slot;
const BASE_URL = `http://localhost:${PORT}`;
const CHANNEL = process.env.PLAYWRIGHT_CHANNEL;
const OUT_DIR = `dist-db-${slot}`;

export default defineConfig({
  testDir: './e2e-db',
  outputDir: './test-results-db',
  fullyParallel: false,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 1 : 0,
  workers: 2,
  reporter: process.env.CI
    ? [['github'], ['html', { open: 'never', outputFolder: 'playwright-report-db' }]]
    : [['list'], ['html', { open: 'never', outputFolder: 'playwright-report-db' }]],
  timeout: 45_000,
  expect: { timeout: 7_000 },
  use: {
    baseURL: BASE_URL,
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
    locale: 'en-GB',
    timezoneId: 'Europe/Sofia',
  },
  projects: [
    {
      name: 'desktop',
      use: {
        ...devices['Desktop Chrome'],
        ...(CHANNEL ? { channel: CHANNEL } : {}),
        viewport: { width: 1440, height: 900 },
      },
    },
    {
      name: 'mobile',
      grep: /@mobile/,
      use: {
        ...devices['Desktop Chrome'],
        ...(CHANNEL ? { channel: CHANNEL } : {}),
        viewport: { width: 390, height: 844 },
        deviceScaleFactor: 3,
        isMobile: true,
        hasTouch: true,
      },
    },
  ],
  webServer: {
    command: `npm run build -- --outDir ${OUT_DIR} && npm run preview -- --outDir ${OUT_DIR} --port ${PORT} --strictPort`,
    url: BASE_URL,
    reuseExistingServer: false,
    timeout: 240_000,
    env: {
      VITE_DATA_SOURCE: 'supabase',
      VITE_SUPABASE_URL: stack.SUPABASE_URL,
      VITE_SUPABASE_ANON_KEY: stack.SUPABASE_ANON_KEY,
      VITE_DEMO_MODE: 'false',
      VITE_CONTRACT_CHECK: 'true',
      VITE_FUNCTIONS_ENABLED: 'true',
      // The stack has the database switch on (scripts/stack-prepare.mjs): these specs walk the SMS steps.
      VITE_PHONE_VERIFICATION: 'true',
      // The stack's functions take card payments through the sink and its database flag is 'ready' (render-slot-config.mjs,
      // stack-prepare.mjs): the dues spec pays by card (M2f.7).
      VITE_PAYMENTS_STRIPE: 'on',
      // The role tips would cover the first page of every flow (TourProvider); none of these specs tests them.
      VITE_E2E_NO_AUTO_TOUR: 'true',
      E2E_SUPABASE_ORIGIN: new URL(stack.SUPABASE_URL).origin,
    },
  },
});
