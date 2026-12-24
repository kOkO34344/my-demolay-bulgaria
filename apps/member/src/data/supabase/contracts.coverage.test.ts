/// <reference types="node" />
import { readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';

import { describe, expect, it } from 'vitest';

import type { Database } from '@db/generated/database.types';

/**
 * M4a.13 contract sweep: every `callRpc('<name>'` literal in the adapter names a function that exists in the generated
 * database types, and every RPC of the shape manifests is either called by an adapter or listed here with the reason.
 */

const ADAPTER = import.meta.dirname;
const MANIFESTS = path.resolve(ADAPTER, '../../../../../supabase/tests/shape-manifests');
const TYPES = path.resolve(ADAPTER, '../../../../../supabase/generated/database.types.ts');

type RpcName = keyof Database['public']['Functions'];

/** Manifest RPCs no adapter calls, with the reason (an RPC may be listed only with one). */
const NOT_USED: Record<string, string> = {
  post_unread_count: 'the unread badge comes from notifications; no screen calls it',
  consent_set: 'consent is recorded by the signup function (M4b)',
  can_i: 'the screens use the policy on the subject; the server re-checks',
  request_resource_download: 'only the resource-download function calls it (M4b)',
  dues_checkout_session:
    'only the payment-checkout function calls it, with the caller token (M2f.5)',
  signup_start: 'service-only; the signup function calls it (M4b)',
  signup_resend: 'service-only; the signup function calls it (M4b)',
  signup_verify: 'service-only; the signup function calls it (M4b)',
  signup_finalize: 'service-only; the signup function calls it (M4b)',
  mfa_reset:
    'no screen yet: a system administrator resets a lost second step with the runbook call (audited RPC)',
  check_assign_role:
    'the role dialog shows the rule through the policy (checkAssignRole, display only); assign_role re-checks on the server',
  dues_checkout_prepare: 'the dues adapter is a stub until M2f.7; remove this line there',
  dues_members: 'the dues adapter is a stub until M2f.7; remove this line there',
  dues_my_overview: 'the dues adapter is a stub until M2f.7; remove this line there',
  dues_overview: 'the dues adapter is a stub until M2f.7; remove this line there',
  dues_person_ledger: 'the dues adapter is a stub until M2f.7; remove this line there',
  dues_receipt_get: 'the dues adapter is a stub until M2f.7; remove this line there',
  dues_record_payment: 'the dues adapter is a stub until M2f.7; remove this line there',
};

function sourceFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const full = path.join(dir, name);
    if (statSync(full).isDirectory()) return name === 'testing' ? [] : sourceFiles(full);
    return /\.ts$/.test(name) && !/\.(test|integration\.test)\.ts$/.test(name) ? [full] : [];
  });
}

const files = sourceFiles(ADAPTER).map((file) => ({ file, text: readFileSync(file, 'utf8') }));
const all = files.map(({ text }) => text).join('\n');

function generatedFunctions(): Set<string> {
  const text = readFileSync(TYPES, 'utf8');
  const start = text.indexOf('\n    Functions: {');
  const end = text.indexOf('\n    Enums: {', start);
  return new Set(
    [...text.slice(start, end).matchAll(/^ {6}([a-z_0-9]+): \{/gm)].map((m) => m[1] ?? ''),
  );
}

function manifestRpcs(): string[] {
  const names = new Set<string>();
  for (const file of readdirSync(MANIFESTS).filter((f) => f.endsWith('.json'))) {
    const json = JSON.parse(readFileSync(path.join(MANIFESTS, file), 'utf8')) as {
      entries: Array<{ kind: string; sql: string }>;
    };
    for (const entry of json.entries) {
      if (entry.kind !== 'rpc') continue;
      for (const match of entry.sql.matchAll(/public\.([a-z_0-9]+)\(/g)) names.add(match[1] ?? '');
    }
  }
  return [...names].sort();
}

describe('contract sweep', () => {
  it('finds the generated functions', () => {
    const known = generatedFunctions();
    expect(known.size).toBeGreaterThan(100);
    expect(known.has('list_posts' satisfies RpcName)).toBe(true);
  });

  it('every callRpc literal names a generated function', () => {
    const known = generatedFunctions();
    const called = [...all.matchAll(/callRpc\(\s*[\w.]+,\s*'([a-z_0-9]+)'/g)].map(
      (m) => m[1] ?? '',
    );
    expect(called.length).toBeGreaterThan(40);
    expect(called.filter((name) => !known.has(name))).toEqual([]);
  });

  it('every manifest RPC is called by an adapter or documented as not used', () => {
    const literals = new Set([...all.matchAll(/'([a-z][a-z_0-9]+)'/g)].map((m) => m[1] ?? ''));
    const unused = manifestRpcs().filter((name) => !literals.has(name));
    expect(unused.filter((name) => !(name in NOT_USED))).toEqual([]);
  });

  it('keeps NOT_USED honest: no listed RPC is called, and each exists in the manifests', () => {
    const manifest = new Set(manifestRpcs());
    const literals = new Set([...all.matchAll(/'([a-z][a-z_0-9]+)'/g)].map((m) => m[1] ?? ''));
    for (const name of Object.keys(NOT_USED)) {
      expect(literals.has(name), `${name} is called, drop it from NOT_USED`).toBe(false);
      expect(manifest.has(name) || generatedFunctions().has(name), name).toBe(true);
    }
  });
});
