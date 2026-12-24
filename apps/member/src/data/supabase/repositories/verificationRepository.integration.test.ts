/// <reference types="node" />
/**
 * M4a.11 integration test: the verification queue against the local full stack
 * (`npm run test:integration -- verification`). `account.verify` is held by `u-national-officer`,
 * `x-nat-officer` and `u-admin` only; no chapter role has it, so a chairman and a secretary are
 * refused by SQL (PT403), and every read of the queue is itself audited.
 */
import { afterAll, describe, expect, it } from 'vitest';

import { ConflictError, ForbiddenError } from '@/data/errors';
import type { Repositories } from '@/data/repositories';
import { idempotent } from '@/data/requestId';
import { e2eCredentials, personaTable, stackEnv } from '@/test/stack/env';

import { createSupabaseClient, createSwitchableStorage } from '../client';
import { createSupabaseRepositories } from '../index';
import type { SupabaseDeps } from '../rpc';
import { createUrlSigner } from '../storage';

const open: SupabaseDeps[] = [];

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

describe('who may see and decide the verification queue', () => {
  it('refuses a chairman and a secretary: no chapter role holds account.verify', async () => {
    for (const key of ['u-advisor', 'u-officer']) {
      const repositories = await signIn(key);
      await expect(repositories.verifications.list()).rejects.toBeInstanceOf(ForbiddenError);
      await expect(
        idempotent(() =>
          repositories.verifications.decide({
            userId: personaTable()['u-s11']?.id ?? '',
            decision: 'approve',
            reason: '',
          }),
        ),
      ).rejects.toBeInstanceOf(ForbiddenError);
    }
  });

  it('lets the verifiers in, with the pending fixtures in the queue', async () => {
    for (const key of ['u-national-officer', 'x-nat-officer', 'u-admin']) {
      const repositories = await signIn(key);
      const queue = await repositories.verifications.list();
      const pending = queue.find((row) => row.userId === personaTable()['u-s11']?.id);
      expect(pending, key).toBeDefined();
      // The queue shows what a verifier needs, and the child check only exists for parents.
      expect(pending).toMatchObject({ memberType: 'active', checks: { child: null } });
    }
  });

  it('keeps a pending minor in the queue but refuses to approve them: the review of minors does', async () => {
    const admin = await signIn('u-admin');
    const userId = personaTable()['u-s11']?.id ?? '';
    expect(
      (await admin.verifications.list()).find((row) => row.userId === userId)?.checks.age,
    ).toBe(14);
    await expect(
      idempotent(() => admin.verifications.decide({ userId, decision: 'approve', reason: '' })),
    ).rejects.toMatchObject({
      constructor: ConflictError,
      reasonKey: 'peopleDb.errors.minorNeedsReview',
    });
    expect((await admin.verifications.list()).some((row) => row.userId === userId)).toBe(true);
  });

  it('audits every read of the queue, because it shows email, phone and birth date', async () => {
    const coordinator = await signIn('u-national-officer');
    const admin = await signIn('u-admin');
    const countViews = async () =>
      (await admin.audit.list({ action: 'member.private_viewed', pageSize: 100 })).total;
    const before = await countViews();
    await coordinator.verifications.list();
    expect(await countViews()).toBeGreaterThan(before);
  });

  it('a decision on someone who is not in the queue is "not found"', async () => {
    const admin = await signIn('u-admin');
    await expect(
      idempotent(() =>
        admin.verifications.decide({
          userId: personaTable()['u-member']?.id ?? '',
          decision: 'approve',
          reason: '',
        }),
      ),
    ).rejects.toMatchObject({ code: 'not_found' });
  });
});
