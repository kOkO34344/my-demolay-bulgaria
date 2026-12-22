import { afterEach, describe, expect, it, vi } from 'vitest';

import { TranslationTaskSchema } from '@db/contracts/integration';

import { ForbiddenError, NotFoundError, ValidationError } from '@/data/errors';
import { idempotent } from '@/data/requestId';

import { createFakeSupabase, fail } from '../testing/fakeClient';
import { contractFixture, NOW_ISO, uuid } from '../testing/fixtures';
import { createSupabaseTranslationRepository } from './translationRepository';

afterEach(() => vi.restoreAllMocks());

const ENTITY = uuid(700);
const task = contractFixture(TranslationTaskSchema, {
  id: `announcement:${ENTITY}`,
  entityType: 'announcement',
  entityId: ENTITY,
  chapterId: null,
  title: { en: 'Hello', bg: 'Здравей' },
  sourceLocale: 'en',
  locales: { en: 'reviewed', bg: 'needs_review' },
  updatedAt: NOW_ISO,
});

describe('listTasks', () => {
  it('sends exactly the keys SQL accepts and leaves absent filters out', async () => {
    const fake = createFakeSupabase({
      rpc: { list_translation_tasks: { items: [task], total: 1 } },
    });
    const repo = createSupabaseTranslationRepository(fake.deps);
    const page = await repo.listTasks({
      state: 'needs_review',
      entityType: 'all',
      locale: 'bg',
      search: '  hall  ',
      limit: 20,
      offset: 40,
    });
    await repo.listTasks();
    const [first, second] = fake.rpcCalls('list_translation_tasks');
    expect(first?.args).toEqual({
      p_query: {
        state: 'needs_review',
        entityType: 'all',
        locale: 'bg',
        search: 'hall',
        limit: 20,
        offset: 40,
      },
    });
    expect(second?.args).toEqual({ p_query: {} });
    expect(page).toEqual({ items: [task], total: 1 });
  });

  it('clamps the limit to 1 to 100 and the offset to zero or more', async () => {
    const fake = createFakeSupabase({ rpc: { list_translation_tasks: { items: [], total: 0 } } });
    const repo = createSupabaseTranslationRepository(fake.deps);
    await repo.listTasks({ limit: 500, offset: -4 });
    await repo.listTasks({ limit: 0 });
    expect(fake.rpcCalls('list_translation_tasks').map((c) => c.args.p_query)).toEqual([
      { limit: 100, offset: 0 },
      { limit: 1 },
    ]);
  });
});

describe('writes', () => {
  it('updateTranslation sends the fields, a null state by default and the request id', async () => {
    const fake = createFakeSupabase({ rpc: { update_translation: task } });
    const repo = createSupabaseTranslationRepository(fake.deps);
    await idempotent(() =>
      repo.updateTranslation({
        entityType: 'announcement',
        entityId: ENTITY,
        locale: 'bg',
        fields: { title: 'Здравей', summary: 'Кратко', body: 'Текст' },
      }),
    );
    await idempotent(() =>
      repo.updateTranslation({
        entityType: 'announcement',
        entityId: ENTITY,
        locale: 'bg',
        fields: { title: 'Здравей' },
        state: 'reviewed',
      }),
    );
    const [one, two] = fake.rpcCalls('update_translation');
    expect(Object.keys(one?.args ?? {})).toEqual([
      'p_entity_type',
      'p_entity_id',
      'p_locale',
      'p_fields',
      'p_state',
      'p_request_id',
    ]);
    expect(one?.args.p_state).toBeNull();
    expect(two?.args.p_state).toBe('reviewed');
  });

  it('normalises fields.<name> markers of a refused edit', async () => {
    const fake = createFakeSupabase({
      rpc: {
        update_translation: () =>
          fail({
            code: 'PT422',
            message: 'integration.errors.invalidFields',
            details: JSON.stringify({ 'fields.title': 'validation.required' }),
            hint: null,
          }),
      },
    });
    const error = await createSupabaseTranslationRepository(fake.deps)
      .updateTranslation({
        entityType: 'announcement',
        entityId: ENTITY,
        locale: 'bg',
        fields: { title: '' },
      })
      .catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ValidationError);
    expect((error as ValidationError).fieldErrors).toEqual({
      'fields.title': 'validation.required',
    });
  });

  it('markReviewed maps the four-eyes refusal to a forbidden error', async () => {
    const fake = createFakeSupabase({
      rpc: {
        mark_translation_reviewed: () =>
          fail({
            code: 'PT403',
            message: 'integration.errors.selfReview',
            details: null,
            hint: 'self_action',
          }),
      },
    });
    await expect(
      idempotent(() =>
        createSupabaseTranslationRepository(fake.deps).markReviewed({
          entityType: 'event',
          entityId: ENTITY,
          locale: 'en',
        }),
      ),
    ).rejects.toBeInstanceOf(ForbiddenError);
  });

  it('refuses a malformed entity id before any call', async () => {
    const fake = createFakeSupabase();
    await expect(
      createSupabaseTranslationRepository(fake.deps).markReviewed({
        entityType: 'event',
        entityId: 'ev-1',
        locale: 'en',
      }),
    ).rejects.toBeInstanceOf(NotFoundError);
    expect(fake.calls).toHaveLength(0);
  });
});
