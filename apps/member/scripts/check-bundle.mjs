#!/usr/bin/env node
/**
 * Fails when demo data or mock code ends up in a production bundle.
 *
 *   npm run check:bundle -w @demolay-bg/member   production-like build; must be clean
 *   node scripts/check-bundle.mjs --sanity        default mock build; must DETECT the strings
 *                                                 (proves the scan works; not run in CI)
 */
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readdirSync, readFileSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const FORBIDDEN = [
  'Demo!',
  '.demo"',
  'admin.demo',
  'simeon.atanasov',
  'createMockRepositories',
  'buildSeedState',
];
const sanity = process.argv.includes('--sanity');

const buildEnv = sanity
  ? { VITE_DATA_SOURCE: 'mock', VITE_DEMO_MODE: 'true' }
  : {
      VITE_DATA_SOURCE: 'api',
      VITE_API_BASE_URL: 'https://api.invalid',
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

  const found = [];
  for (const file of walk(outDir)) {
    if (!/\.(js|mjs|css|html|json|webmanifest|map)$/.test(file)) continue;
    const text = readFileSync(file, 'utf8');
    for (const needle of FORBIDDEN) {
      if (text.includes(needle)) found.push({ file: path.relative(outDir, file), needle });
    }
  }

  const label = sanity ? 'mock build (sanity)' : 'production-like build';
  if (found.length > 0) {
    console.log(`check:bundle: ${label} contains forbidden strings:`);
    for (const { file, needle } of found) console.log(`  ${needle}  in  ${file}`);
  } else {
    console.log(`check:bundle: ${label} contains none of: ${FORBIDDEN.join(', ')}`);
  }
  const failed = sanity ? found.length === 0 : found.length > 0;
  process.exit(failed ? 1 : 0);
} finally {
  rmSync(outDir, { recursive: true, force: true });
}
