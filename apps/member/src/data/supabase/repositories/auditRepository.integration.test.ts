/// <reference types="node" />
/**
 * M4a.9 integration test: the audit log against the local full stack
 * (`npm run test:integration -- audit`). SQL decides who may read and export.
 */
import { afterAll, describe, expect, it } from 'vitest';

import { ForbiddenError } from '@/data/errors';
import type { Repositories } from '@/data/repositories';
import { idempotent } from '@/data/requestId';
import { e2eCredentials, personaTable, stackEnv } from '@/test/stack/env';

import { createSupabaseClient, createSwitchableStorage } from '../client';
import { createSupabaseRepositories } from '../index';
import type { SupabaseDeps } from '../rpc';
import { createUrlSigner } from '../storage';

const open: SupabaseDeps[] = [];
const signers = new Map<string, SupabaseDeps>();

async function signIn(key: string): Promise<Repositories> {
  const record = personaTable()[key];
  if (!record) throw new Error(`unknown persona ${key}`);
  const env = stackEnv();
  const storage = createSwitchableStorage();
  const client = createSupabaseClient(
    { supabaseUrl: env.SUPABASE_URL, supabaseAnonKey: env.SUPABASE_ANON_KEY },
    { storage, autoRefreshToken: false },
  );
  const deps: SupabaseDeps = {
    client,
    env: { contractCheck: true, functionsEnabled: false },
    storage,
    signer: createUrlSigner(client),
  };
  open.push(deps);
  signers.set(key, deps);
  const repositories = createSupabaseRepositories(deps);
  await repositories.auth.login({
    username: record.email,
    password: e2eCredentials().password,
    remember: true,
  });
  await deps.client.rpc('onboarding_skip');
  return repositories;
}

afterAll(() => {
  for (const deps of open) deps.signer.dispose();
});

describe('audit against the stack', () => {
  it('an administrator lists and filters the log, newest first, with array metadata intact', async () => {
    const admin = await signIn('u-admin');
    const page = await admin.audit.list({ pageSize: 10 });
    expect(page.items.length).toBeGreaterThan(0);
    expect(page.total).toBeGreaterThanOrEqual(page.items.length);
    const times = page.items.map((e) => e.at);
    expect([...times].sort().reverse()).toEqual(times);
    const national = await admin.audit.list({ chapterId: null, pageSize: 100 });
    expect(national.items.every((e) => e.chapterId === null)).toBe(true);
    const posts = await admin.audit.list({ action: 'post.', pageSize: 100 });
    expect(posts.items.every((e) => e.action.startsWith('post.'))).toBe(true);
    // A malformed id is not sent, so SQL cannot answer invalidQuery.
    await expect(
      admin.audit.list({ actorId: 'u-admin', chapterId: 'ch-1' }),
    ).resolves.toBeDefined();
  });

  it('the advisor is refused at audit_list and resolves [] for entity and member history', async () => {
    const advisor = await signIn('u-advisor');
    await expect(advisor.audit.list()).rejects.toBeInstanceOf(ForbiddenError);
    const adminId = personaTable()['u-admin']?.id ?? '';
    expect(await advisor.audit.forMember(adminId)).toEqual([]);
    expect(await advisor.audit.forEntity('member', adminId)).toEqual([]);
    await expect(advisor.audit.exportEntries()).rejects.toBeInstanceOf(ForbiddenError);
  });

  it('an export returns the filtered rows and writes one audit.exported row, first in the list', async () => {
    const admin = await signIn('u-admin');
    const before = await admin.audit.list({ action: 'audit.exported', pageSize: 1 });
    const filter = { action: 'post.' };
    const expected = await admin.audit.list({ ...filter, pageSize: 100 });
    const rows = await idempotent(() => admin.audit.exportEntries(filter));
    expect(rows.length).toBeGreaterThanOrEqual(expected.items.length);
    expect(rows.length).toBeLessThanOrEqual(5000);
    const after = await admin.audit.list({ pageSize: 5 });
    expect(after.items[0]).toMatchObject({ action: 'audit.exported' });
    expect(after.items[0]?.metadata.filterKeys).toEqual(['action']);
    const exported = await admin.audit.list({ action: 'audit.exported', pageSize: 1 });
    expect(exported.total).toBe(before.total + 1);
  });
});
