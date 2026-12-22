/// <reference types="node" />
/**
 * The environment of a local full stack, for Node-side code only (integration tests and the e2e-db harness).
 * Everything comes from `.db-slots/<DM_SLOT>/stack.env`, which `npm run stack:prepare` writes from
 * `scripts/db-slot.sh env`. A SUPABASE_URL or key already present in `process.env` is never read, so these tests
 * cannot be pointed at a remote project by an environment override.
 */
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';

export interface StackEnv {
  SUPABASE_URL: string;
  SUPABASE_ANON_KEY: string;
  SUPABASE_SERVICE_ROLE_KEY: string;
  MAIL_URL: string;
  DATABASE_URL: string;
  E2E_PORT: string;
}

export interface PersonaRecord {
  id: string;
  email: string;
  status: string;
  memberType: string;
}

export const repoRoot = path.resolve(import.meta.dirname, '../../../../..');

const REQUIRED: (keyof StackEnv)[] = [
  'SUPABASE_URL',
  'SUPABASE_ANON_KEY',
  'SUPABASE_SERVICE_ROLE_KEY',
  'MAIL_URL',
  'DATABASE_URL',
  'E2E_PORT',
];
const LOCAL_HOSTS = new Set(['127.0.0.1', 'localhost']);

/** Parses `KEY=value` lines (optionally quoted); comments and blank lines are skipped. */
export function parseEnvFile(text: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const line of text.split(/\r?\n/)) {
    const match = /^\s*([A-Za-z_][A-Za-z0-9_]*)=(.*)$/.exec(line);
    if (!match) continue;
    let value = (match[2] ?? '').trim();
    if (/^".*"$/.test(value) || /^'.*'$/.test(value)) value = value.slice(1, -1);
    out[match[1] ?? ''] = value;
  }
  return out;
}

/** The slot from DM_SLOT; a clear error when it is missing or not a full-stack slot. */
export function slotFrom(value: string | undefined = process.env.DM_SLOT): number {
  const slot = Number(value);
  if (!value || !Number.isInteger(slot) || slot < 1 || slot > 11) {
    throw new Error('DM_SLOT is required (1 to 11), for example: export DM_SLOT=9 DM_STACK=full');
  }
  return slot;
}

export function slotDir(slot: number, root = repoRoot): string {
  return path.join(root, '.db-slots', String(slot));
}

/** Validates the parsed stack.env: every key present, API and mail hosts local. */
export function toStackEnv(values: Record<string, string>): StackEnv {
  for (const key of REQUIRED) {
    if (!values[key]) throw new Error(`stack.env has no ${key}; run npm run stack:prepare`);
  }
  for (const key of ['SUPABASE_URL', 'MAIL_URL'] as const) {
    const host = new URL(values[key] ?? '').hostname;
    if (!LOCAL_HOSTS.has(host))
      throw new Error(`stack.env ${key} is not local (${host}); refusing`);
  }
  return Object.fromEntries(REQUIRED.map((key) => [key, values[key] ?? ''])) as unknown as StackEnv;
}

let cached: StackEnv | undefined;

/** The prepared stack of `DM_SLOT` (read once per process). */
export function stackEnv(): StackEnv {
  if (cached) return cached;
  const file = path.join(slotDir(slotFrom()), 'stack.env');
  if (!existsSync(file)) {
    throw new Error(
      `${file} is missing; run scripts/db-slot.sh up, reset and npm run stack:prepare`,
    );
  }
  cached = toStackEnv(parseEnvFile(readFileSync(file, 'utf8')));
  return cached;
}

let personas: Record<string, PersonaRecord> | undefined;

/** The persona table `stack-prepare` wrote. */
export function personaTable(): Record<string, PersonaRecord> {
  if (personas) return personas;
  const file = path.join(slotDir(slotFrom()), 'personas.json');
  if (!existsSync(file)) throw new Error(`${file} is missing; run npm run stack:prepare`);
  personas = JSON.parse(readFileSync(file, 'utf8')) as Record<string, PersonaRecord>;
  return personas;
}

export interface E2eCredentials {
  password: string;
  testOtp: Record<string, string>;
}

export function e2eCredentials(): E2eCredentials {
  return JSON.parse(
    readFileSync(path.join(repoRoot, 'supabase/fixtures/e2e-credentials.json'), 'utf8'),
  ) as E2eCredentials;
}
