/**
 * Shape conformance: runs every manifest entry against the database and fails on any missing, extra or
 * mistyped key.
 *   npm run db:shape            (reads $DM_SLOT, or $DATABASE_URL)
 * Manifests live in supabase/tests/shape-manifests/<domain>.json:
 *   { "entries": [
 *       { "kind": "rpc", "name": "get_me", "persona": "u-member", "sql": "select public.get_me()",
 *         "contract": "foundation", "schema": "currentMemberSchema" },
 *       { "kind": "view", "name": "public_chapters", "expectedColumns": ["id", "slug"] } ] }
 * `rpc` entries run as the persona (JWT claims plus `set local role authenticated`, rolled back) and
 * `safeParse` the first column of the first row with the named zod schema exported by
 * supabase/contracts/<contract>.ts (an app schema re-exported there, or an override). `view` entries
 * only compare the column list; views are not zod-parsed in M3.
 */
import { createHash } from 'node:crypto';
import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';

import pg from 'pg';
import type { ZodType } from 'zod';

const ROOT = path.resolve(import.meta.dirname, '..');
const MANIFESTS = path.join(ROOT, 'tests', 'shape-manifests');

interface RpcEntry {
  kind: 'rpc';
  name: string;
  persona: string;
  sql: string;
  contract: string;
  schema: string;
}
interface ViewEntry {
  kind: 'view';
  name: string;
  expectedColumns: string[];
}
type Entry = RpcEntry | ViewEntry;

const contracts = import.meta.glob<Record<string, unknown>>('../contracts/*.ts', { eager: true });

function connectionString(): string {
  if (process.env.DATABASE_URL) return process.env.DATABASE_URL;
  const slot = process.env.DM_SLOT;
  if (slot === undefined || !/^\d+$/.test(slot)) {
    throw new Error('shape-check: export DM_SLOT (or DATABASE_URL) first.');
  }
  return `postgresql://postgres:postgres@127.0.0.1:${54322 + 1000 * Number(slot)}/postgres`;
}

/** Same md5('dm:' || key) uuid the pgTAP helper tests.uid() computes. */
function uid(key: string): string {
  const h = createHash('md5').update(`dm:${key}`).digest('hex');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20, 32)}`;
}

function schemaOf(contract: string, name: string): ZodType {
  const mod = Object.entries(contracts).find(([file]) => file.endsWith(`/${contract}.ts`))?.[1];
  const schema = mod?.[name];
  if (!schema || typeof (schema as ZodType).safeParse !== 'function') {
    throw new Error(`contracts/${contract}.ts does not export a zod schema named ${name}`);
  }
  return schema as ZodType;
}

async function runRpc(client: pg.Client, entry: RpcEntry): Promise<string[]> {
  const claims = JSON.stringify({
    sub: uid(entry.persona),
    role: 'authenticated',
    aud: 'authenticated',
  });
  await client.query('begin');
  try {
    await client.query(
      "select set_config('request.jwt.claims', $1, true), set_config('request.jwt.claim.sub', $2, true)",
      [claims, uid(entry.persona)],
    );
    await client.query('set local role authenticated');
    const config: pg.QueryArrayConfig = { text: entry.sql, rowMode: 'array' };
    const result = await client.query<unknown[]>(config);
    const value = result.rows[0]?.[0];
    const parsed = schemaOf(entry.contract, entry.schema).safeParse(value);
    if (parsed.success) return [];
    return parsed.error.issues.map((i) => `${i.path.join('.') || '(root)'}: ${i.message}`);
  } finally {
    await client.query('rollback');
  }
}

async function runView(client: pg.Client, entry: ViewEntry): Promise<string[]> {
  const result = await client.query<{ column_name: string }>(
    "select column_name from information_schema.columns where table_schema = 'public' and table_name = $1",
    [entry.name],
  );
  const actual = result.rows.map((r) => r.column_name).sort();
  const expected = [...entry.expectedColumns].sort();
  const missing = expected.filter((c) => !actual.includes(c));
  const extra = actual.filter((c) => !expected.includes(c));
  return [
    ...missing.map((c) => `missing column ${c}`),
    ...extra.map((c) => `unexpected column ${c}`),
  ];
}

async function main(): Promise<void> {
  const client = new pg.Client({ connectionString: connectionString() });
  await client.connect();
  let failures = 0;
  let checked = 0;
  try {
    for (const file of readdirSync(MANIFESTS)
      .filter((f) => f.endsWith('.json'))
      .sort()) {
      const manifest = JSON.parse(readFileSync(path.join(MANIFESTS, file), 'utf8')) as {
        entries: Entry[];
      };
      for (const entry of manifest.entries) {
        checked += 1;
        let problems: string[];
        try {
          problems =
            entry.kind === 'rpc' ? await runRpc(client, entry) : await runView(client, entry);
        } catch (error) {
          problems = [error instanceof Error ? error.message : String(error)];
        }
        if (problems.length > 0) {
          failures += 1;
          console.error(`FAIL ${file} ${entry.kind} ${entry.name}`);
          for (const p of problems) console.error(`  ${p}`);
        } else {
          console.log(`ok   ${file} ${entry.kind} ${entry.name}`);
        }
      }
    }
  } finally {
    await client.end();
  }
  console.log(`${checked - failures}/${checked} shape entries conform`);
  if (failures > 0) process.exit(1);
}

await main();
