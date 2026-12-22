/// <reference types="node" />
/**
 * M4a.10 integration test: translations against the local full stack
 * (`npm run test:integration -- translation`). The national coordinator and the administrator work
 * the queue; the four-eyes rule decides who may review.
 */
import { afterAll, describe, expect, it } from 'vitest';

import { ForbiddenError, ValidationError } from '@/data/errors';
import type { Repositories } from '@/data/repositories';
import { idempotent } from '@/data/requestId';
import type { TranslationTask } from '@/domain';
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

const run = Date.now().toString(36);

describe('translations against the stack', () => {
  it('lists a page with a total and honours limit and offset', async () => {
    const coordinator = await signIn('u-national-officer');
    const first = await coordinator.translations.listTasks({ state: 'all', limit: 2, offset: 0 });
    expect(first.total).toBeGreaterThan(0);
    expect(first.items.length).toBeLessThanOrEqual(2);
    if (first.total > 2) {
      const next = await coordinator.translations.listTasks({ state: 'all', limit: 2, offset: 2 });
      expect(next.items.map((t) => t.id)).not.toEqual(first.items.map((t) => t.id));
      expect(next.total).toBe(first.total);
    }
    const resources = await coordinator.translations.listTasks({
      state: 'all',
      entityType: 'resource',
    });
    for (const task of resources.items) expect(task.entityType).toBe('resource');
  });

  it('an editor saves a translation, a different person reviews it, and the editor may not', async () => {
    const editor = await signIn('u-national-officer');
    const reviewer = await signIn('u-admin');
    const page = await editor.translations.listTasks({
      state: 'all',
      entityType: 'resource',
      limit: 100,
    });
    const task = page.items.find((t) => t.locales.bg !== 'missing' && t.locales.en !== 'missing');
    expect(task).toBeDefined();
    const target = task!;
    const locale = 'bg';

    // Saving as "needs review" moves the language there whatever state it was in.
    const fields = { title: `Title ${run}`, description: `Description ${run}` };
    const saved: TranslationTask = await idempotent(() =>
      editor.translations.updateTranslation({
        entityType: 'resource',
        entityId: target.entityId,
        locale,
        fields,
        state: 'needs_review',
      }),
    );
    expect(saved.id).toBe(target.id);
    expect(saved.locales[locale]).toBe('needs_review');

    const selfReview = await idempotent(() =>
      editor.translations.markReviewed({
        entityType: 'resource',
        entityId: target.entityId,
        locale,
      }),
    ).catch((e: unknown) => e);
    expect(selfReview).toBeInstanceOf(ForbiddenError);
    expect(selfReview).toMatchObject({ reason: 'self_action' });

    const reviewed = await idempotent(() =>
      reviewer.translations.markReviewed({
        entityType: 'resource',
        entityId: target.entityId,
        locale,
      }),
    );
    expect(reviewed.locales[locale]).toBe('reviewed');
  });

  it('a refused edit names the field', async () => {
    const editor = await signIn('u-national-officer');
    const page = await editor.translations.listTasks({ state: 'all', limit: 1 });
    const task = page.items[0];
    if (!task) return;
    const error = await idempotent(() =>
      editor.translations.updateTranslation({
        entityType: task.entityType,
        entityId: task.entityId,
        locale: 'bg',
        fields: { title: '' },
      }),
    ).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ValidationError);
    expect(
      Object.keys((error as ValidationError).fieldErrors).some((k) => k.startsWith('fields.')),
    ).toBe(true);
  });

  it('a plain member is refused', async () => {
    const member = await signIn('u-member');
    await expect(member.translations.listTasks()).rejects.toBeInstanceOf(ForbiddenError);
  });
});
