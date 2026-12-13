#!/usr/bin/env node
// Renders .db-slots/<N>/supabase/config.jsonc from the committed supabase/config.jsonc.
//   node scripts/render-slot-config.mjs <N> [--copy] [--print]
// Slot N >= 1: project_id "dm-slot<N>", 1000*N added to every port key, analytics disabled.
// migrations/, tests/ and seeds/ are symlinked to the invoking worktree (or copied with --copy,
// which is also the fallback when DM_SLOT_COPY=1). --print writes the config to stdout only.
import {
  cpSync,
  existsSync,
  mkdirSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const slot = Number(process.argv[2]);
const copy = process.argv.includes('--copy') || process.env.DM_SLOT_COPY === '1';
const printOnly = process.argv.includes('--print');
if (!Number.isInteger(slot) || slot < 1) {
  console.error('usage: render-slot-config.mjs <N>=1..9 [--copy] [--print]');
  process.exit(2);
}

/** Strips // and block comments outside strings, then trailing commas. */
function stripJsonc(text) {
  let out = '';
  let inString = false;
  for (let i = 0; i < text.length; i += 1) {
    const c = text[i];
    const n = text[i + 1];
    if (inString) {
      out += c;
      if (c === '\\') {
        out += n;
        i += 1;
      } else if (c === '"') inString = false;
      continue;
    }
    if (c === '"') {
      inString = true;
      out += c;
    } else if (c === '/' && n === '/') {
      while (i < text.length && text[i] !== '\n') i += 1;
      out += '\n';
    } else if (c === '/' && n === '*') {
      i += 2;
      while (i < text.length && !(text[i] === '*' && text[i + 1] === '/')) i += 1;
      i += 1;
    } else out += c;
  }
  return out.replace(/,(\s*[}\]])/g, '$1');
}

const PORT_KEYS = new Set(['port', 'shadow_port', 'smtp_port', 'pop3_port', 'inspector_port']);
function shift(node) {
  if (Array.isArray(node)) return node.map(shift);
  if (node && typeof node === 'object') {
    return Object.fromEntries(
      Object.entries(node).map(([k, v]) => [
        k,
        PORT_KEYS.has(k) && typeof v === 'number' ? v + 1000 * slot : shift(v),
      ]),
    );
  }
  return node;
}

const config = shift(
  JSON.parse(stripJsonc(readFileSync(join(root, 'supabase/config.jsonc'), 'utf8'))),
);
config.project_id = `dm-slot${slot}`;
config.analytics = { ...(config.analytics ?? {}), enabled: false };
const rendered = `${JSON.stringify(config, null, 2)}\n`;

if (printOnly) {
  process.stdout.write(rendered);
  process.exit(0);
}

const dir = join(root, '.db-slots', String(slot), 'supabase');
mkdirSync(dir, { recursive: true });
writeFileSync(join(dir, 'config.jsonc'), rendered);
for (const name of ['migrations', 'tests', 'seeds']) {
  const target = join(dir, name);
  rmSync(target, { recursive: true, force: true });
  const source = join(root, 'supabase', name);
  if (!existsSync(source)) continue;
  if (copy) cpSync(source, target, { recursive: true });
  else symlinkSync(source, target, 'dir');
}
console.log(dir);
