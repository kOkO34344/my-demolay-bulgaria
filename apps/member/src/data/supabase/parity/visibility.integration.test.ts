/// <reference types="node" />
/**
 * M4a.13 visibility parity (decision 33): the TypeScript policy and the database agree on which posts, events and
 * resources each persona sees. SQL (RLS and `app.can_view_*_row`) is the source of truth; any mismatch fails with the
 * persona, the entity and both answers. Run with `npm run test:integration -- parity`.
 */
import { readFileSync } from 'node:fs';
import path from 'node:path';

import { Client } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { canViewAnnouncement, canViewEvent, canViewResource } from '@/auth/policy';
import { personaClient } from '@/test/stack/client';
import { personaTable, repoRoot, stackEnv } from '@/test/stack/env';

import {
  difference,
  disposeAll,
  fetchVisible,
  personaView,
  signInDeps,
  type PersonaView,
  type Universe,
} from './universe';

/** The persona keys of `personas.json` by status, the source the sign-in set is derived from. */
const fixture = JSON.parse(
  readFileSync(path.join(repoRoot, 'supabase/fixtures/personas.json'), 'utf8'),
) as { personas: Array<{ key: string; status: string }> };

const signIn = fixture.personas.filter((p) => p.status === 'active').map((p) => p.key);
const refused = fixture.personas.filter((p) => p.status !== 'active').map((p) => p.key);
const EXPECTED_SIGN_IN = 27;

let universe: Universe;
const views = new Map<string, PersonaView>();
const table: string[][] = [];

afterAll(() => {
  disposeAll();
  // eslint-disable-next-line no-console
  console.info(
    ['persona'.padEnd(18), 'posts', 'events', 'resources']
      .join(' | ')
      .concat('\n', table.map((row) => row.join(' | ')).join('\n')),
  );
});

beforeAll(async () => {
  universe = await fetchVisible(await signInDeps('u-admin'));
}, 120_000);

describe('persona set', () => {
  it('derives the signable personas from personas.json', () => {
    expect(signIn.length).toBe(EXPECTED_SIGN_IN);
    expect(new Set([...signIn, ...refused]).size).toBe(fixture.personas.length);
    for (const key of signIn) expect(personaTable()[key], key).toBeDefined();
  });

  it('refuses every other persona at sign-in', async () => {
    expect(refused.length).toBe(fixture.personas.length - EXPECTED_SIGN_IN);
    for (const key of refused) {
      await expect(personaClient(key), key).rejects.toBeDefined();
    }
  }, 120_000);
});

describe('the universe', () => {
  it('holds every row of posts, events and resources', async () => {
    // The tables are closed to every API role, so the totals come from a direct connection to the local database.
    const db = new Client({ connectionString: stackEnv().DATABASE_URL });
    await db.connect();
    const counts: number[] = [];
    try {
      for (const name of ['posts', 'events', 'resources']) {
        const result = await db.query<{ n: string }>(`select count(*) as n from public.${name}`);
        counts.push(Number(result.rows[0]?.n ?? 0));
      }
    } finally {
      await db.end();
    }
    expect({
      posts: universe.posts.length,
      events: universe.events.length,
      resources: universe.resources.length,
    }).toEqual({ posts: counts[0], events: counts[1], resources: counts[2] });
    expect(universe.posts.length).toBeGreaterThan(0);
    expect(universe.events.length).toBeGreaterThan(0);
    expect(universe.resources.length).toBeGreaterThan(0);
  });
});

describe('policy against SQL, per persona', () => {
  for (const key of signIn) {
    it(`${key}: posts, events and resources agree`, async () => {
      const view = await personaView(key);
      views.set(key, view);

      const mismatches: string[] = [];
      const check = (
        entity: string,
        rows: Array<{ id: string }>,
        seen: ReadonlySet<string>,
        allowed: (row: never) => boolean,
      ) => {
        const expected = new Set(rows.filter((row) => allowed(row as never)).map((row) => row.id));
        for (const id of difference(expected, seen)) {
          mismatches.push(`${key} ${entity} ${id}: TypeScript allows, SQL hides`);
        }
        for (const id of difference(seen, expected)) {
          mismatches.push(`${key} ${entity} ${id}: SQL returns, TypeScript refuses`);
        }
        return expected.size;
      };

      const posts = check('post', universe.posts, view.posts, (row) =>
        canViewAnnouncement(view.subject, row as never),
      );
      const events = check('event', universe.events, view.events, (row) =>
        canViewEvent(view.subject, row as never),
      );
      const resources = check('resource', universe.resources, view.resources, (row) =>
        canViewResource(view.subject, row as never),
      );
      table.push([key.padEnd(18), String(posts), String(events), String(resources)]);
      expect(mismatches).toEqual([]);
    }, 60_000);
  }
});
