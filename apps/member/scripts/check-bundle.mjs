#!/usr/bin/env node
/**
 * Fails when demo data, mock code or a service-role secret ends up in a non-mock bundle.
 *
 *   npm run check:bundle -w @demolay-bg/member   supabase build; must be clean
 *   node scripts/check-bundle.mjs --sanity        default mock build; must DETECT the demo strings
 *                                                 (proves the scan works; not run in CI)
 *
 * The scanner (needles, the `sb_secret_` pattern and the JWT decode) is in bundleScan.mjs.
 */
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readdirSync, readFileSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { DEMO_NEEDLES, FORBIDDEN, scanFiles } from './bundleScan.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const sanity = process.argv.includes('--sanity');

// The dummy URL and key only have to pass the build-time validation; nothing connects to them.
const buildEnv = sanity
  ? { VITE_DATA_SOURCE: 'mock', VITE_DEMO_MODE: 'true' }
  : {
      VITE_DATA_SOURCE: 'supabase',
      VITE_SUPABASE_URL: 'https://bundle-check.invalid',
      VITE_SUPABASE_ANON_KEY: 'bundle-check',
      VITE_DEMO_MODE: 'false',
    };

function walk(dir) {
  return readdirSync(dir).flatMap((name) => {
    const full = path.join(dir, name);
    return statSync(full).isDirectory() ? walk(full) : [full];
  });
}

const outDir = mkdtempSync(path.join(tmpdir(), 'mdb-bundle-'));
try {
  const build = spawnSync('npx', ['vite', 'build', '--outDir', outDir, '--emptyOutDir'], {
    cwd: root,
    env: { ...process.env, ...buildEnv },
    stdio: ['ignore', 'ignore', 'inherit'],
  });
  if (build.status !== 0) {
    console.error('check:bundle: the build failed');
    process.exit(1);
  }

  const files = walk(outDir)
    .filter((file) => /\.(js|mjs|css|html|json|webmanifest|map)$/.test(file))
    .map((file) => ({ file: path.relative(outDir, file), text: readFileSync(file, 'utf8') }));
  // The sanity build only has to find the demo strings; the secret checks apply to the real build.
  const found = sanity
    ? scanFiles(files, { needles: DEMO_NEEDLES, patterns: [] })
    : scanFiles(files);

  const label = sanity ? 'mock build (sanity)' : 'supabase build';
  if (found.length > 0) {
    console.log(`check:bundle: ${label} contains forbidden strings:`);
    for (const { file, needle } of found) console.log(`  ${needle}  in  ${file}`);
  } else {
    console.log(
      `check:bundle: ${label} contains none of: ${FORBIDDEN.join(', ')}, sb_secret_<key>, a service-role JWT`,
    );
  }
  const failed = sanity ? found.length === 0 : found.length > 0;
  process.exit(failed ? 1 : 0);
} finally {
  rmSync(outDir, { recursive: true, force: true });
}
