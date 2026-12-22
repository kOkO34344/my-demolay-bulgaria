#!/usr/bin/env node
// Checks the deployed staging app: not indexed, the security headers of vercel.json, and no Supabase
// key other than the publishable one in the build.
//   node scripts/staging-urls-check.mjs <https address>
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { decodeJwtPayload } from '../apps/member/scripts/bundleScan.mjs';
import { ROOT, StagingError, consoleIo, runAsScript } from './lib/staging.mjs';

const MAX_FILES = 200;
const JWT = /eyJ[A-Za-z0-9_-]{4,}\.eyJ[A-Za-z0-9_-]{4,}\.[A-Za-z0-9_-]*/g;

export function expectedCsp(root = ROOT) {
  const config = JSON.parse(readFileSync(join(root, 'apps/member/vercel.json'), 'utf8'));
  return config.headers
    .find((rule) => rule.source === '/(.*)')
    .headers.find((header) => header.key === 'Content-Security-Policy').value;
}

/** Every key-shaped value of a text, judged: `publishable`, or the reason it must not be there. */
export function keysIn(text) {
  const found = [];
  for (const token of text.match(JWT) ?? []) {
    const role = decodeJwtPayload(token)?.role;
    if (role) found.push(role === 'anon' ? 'publishable' : `a JWT with role ${role}`);
  }
  if (/sb_secret_[A-Za-z0-9_-]{8,}/.test(text)) found.push('a secret key');
  if (/sb_publishable_[A-Za-z0-9_-]{8,}/.test(text)) found.push('publishable');
  return found;
}

export function scriptPaths(text) {
  return [...text.matchAll(/(?:\/assets\/|\.\/)[A-Za-z0-9_.-]+\.js/g)].map((m) =>
    m[0].startsWith('./') ? `/assets/${m[0].slice(2)}` : m[0],
  );
}

export async function check(base, { fetch: send = fetch, root = ROOT } = {}) {
  const problems = [];
  const get = async (path) => {
    const response = await send(new URL(path, base));
    return { response, text: await response.text() };
  };

  let html = '';
  for (const path of ['/', '/login']) {
    const { response, text } = await get(path);
    if (path === '/') html = text;
    if (response.status !== 200) {
      problems.push(`${path} answered HTTP ${response.status} (is Vercel Authentication off?)`);
      continue;
    }
    if (response.headers.get('x-robots-tag') !== 'noindex, nofollow') {
      problems.push(`${path}: X-Robots-Tag is not "noindex, nofollow"`);
    }
    if (response.headers.get('content-security-policy') !== expectedCsp(root)) {
      problems.push(`${path}: Content-Security-Policy differs from vercel.json`);
    }
    if (!response.headers.get('strict-transport-security')) {
      problems.push(`${path}: no Strict-Transport-Security`);
    }
  }

  const robots = await get('/robots.txt');
  const lines = robots.text.split('\n').map((l) => l.trim());
  if (!lines.includes('User-agent: *') || !lines.includes('Disallow: /')) {
    problems.push('/robots.txt does not disallow everything');
  }

  const queue = scriptPaths(html);
  const seen = new Set();
  const keys = keysIn(html);
  while (queue.length > 0 && seen.size < MAX_FILES) {
    const path = queue.shift();
    if (seen.has(path)) continue;
    seen.add(path);
    const { response, text } = await get(path);
    if (response.status !== 200) continue;
    keys.push(...keysIn(text));
    queue.push(...scriptPaths(text));
  }
  for (const key of new Set(keys.filter((k) => k !== 'publishable'))) {
    problems.push(`the build contains ${key}`);
  }
  if (!keys.includes('publishable')) problems.push('no publishable key found in the build');
  return problems;
}

export async function main(argv, deps = {}) {
  const { io = consoleIo } = deps;
  const address = argv[0];
  if (argv.length !== 1 || !/^https:\/\/[^/]+\/?$/.test(address ?? '')) {
    throw new StagingError('usage: staging-urls-check.mjs https://<staging address>');
  }
  const problems = await check(address, deps);
  for (const problem of problems) io.err(`FAIL  ${problem}`);
  if (problems.length === 0) io.out('PASS  staging address: headers, robots.txt and keys');
  return problems.length === 0 ? 0 : 1;
}

runAsScript(import.meta.url, main);
