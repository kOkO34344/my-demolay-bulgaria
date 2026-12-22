import { describe, expect, it } from 'vitest';

import { TranslationTaskListSchema, TranslationTaskSchema } from '@db/contracts/integration';

import { ValidationError } from '@/data/errors';
import { idempotent } from '@/data/requestId';

import { createFakeSupabase, fail } from '../testing/fakeClient';
import { contractFixture, NOW_ISO, uuid } from '../testing/fixtures';
import { createSupabaseTranslationRepository } from './translationRepository';

/** Any request id (a fresh UUID per user action). */
const ANY_ID = expect.any(String) as string;

const ENTITY = uuid(800);
const task = contractFixture(TranslationTaskSchema, {
  id: `announcement:${ENTITY}`,
  entityType: 'announcement',
  entityId: ENTITY,
  chapterId: null,
  title: { en: 'Calendar', bg: 'Календар' },
  sourceLocale: 'en',
  locales: { en: 'reviewed', bg: 'needs_review' },
  updatedAt: NOW_ISO,
});

describe('translations', () => {
  it('lists with exactly the SQL query keys and no unwrapping', async () => {
    const page = contractFixture(TranslationTaskListSchema, { items: [task], total: 41 });
    const fake = createFakeSupabase({ rpc: { list_translation_tasks: page } });
    const repo = createSupabaseTranslationRepository(fake.deps);
    expect(
      await repo.listTasks({
        state: 'needs_review',
        entityType: 'all',
        locale: 'bg',
        search: ' cal ',
        limit: 20,
        offset: 20,
      }),
    ).toEqual(page);
    expect(fake.rpcCalls('list_translation_tasks')[0]?.args).toEqual({
      p_query: { state: 'needs_review', locale: 'bg', search: 'cal', limit: 20, offset: 20 },
    });
    await repo.listTasks();
    expect(fake.rpcCalls('list_translation_tasks')[1]?.args).toEqual({ p_query: {} });
  });

  it('updates and reviews with the request id', async () => {
    const fake = createFakeSupabase({
      rpc: { update_translation: task, mark_translation_reviewed: task },
    });
    const repo = createSupabaseTranslationRepository(fake.deps);
    await idempotent(() =>
      repo.updateTranslation({
        entityType: 'announcement',
        entityId: ENTITY,
        locale: 'bg',
        fields: { title: 'Календар' },
        state: 'reviewed',
      }),
    );
    await idempotent(() =>
      repo.markReviewed({ entityType: 'announcement', entityId: ENTITY, locale: 'bg' }),
    );
    expect(fake.rpcCalls('update_translation')[0]?.args).toMatchObject({
      p_entity_type: 'announcement',
      p_entity_id: ENTITY,
      p_locale: 'bg',
      p_fields: { title: 'Календар' },
      p_state: 'reviewed',
      p_request_id: ANY_ID,
    });
    expect(fake.rpcCalls('mark_translation_reviewed')[0]?.args).toMatchObject({
      p_entity_type: 'announcement',
      p_locale: 'bg',
      p_request_id: ANY_ID,
    });
    expect(fake.rpcCalls('mark_translation_reviewed')[0]?.args).not.toHaveProperty('p_state');
  });

  it('turns a field error of SQL into a ValidationError', async () => {
    const fake = createFakeSupabase({
      rpc: {
        update_translation: fail({
          code: 'PT422',
          message: 'validation.required',
          details: JSON.stringify({ 'fields.title': 'validation.required' }),
          hint: null,
        }),
      },
    });
    await expect(
      createSupabaseTranslationRepository(fake.deps).updateTranslation({
        entityType: 'announcement',
        entityId: ENTITY,
        locale: 'bg',
        fields: { title: '' },
      }),
    ).rejects.toBeInstanceOf(ValidationError);
  });
});
