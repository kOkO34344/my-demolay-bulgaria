import { describe, expect, it } from 'vitest';

import {
  chapterQuestionnaireEnabledSchema,
  chapterQuestionnaireMineSchema,
  chapterQuestionnaireOverviewSchema,
  chapterQuestionnaireReviewedSchema,
} from '@db/contracts/chapterQuestionnaire';

import { NotFoundError, ValidationError } from '@/data/errors';
import { emptyQuestionnaireInput } from '@/domain/rules';

import { createFakeSupabase, fail } from '../testing/fakeClient';
import { CHAPTER_ID, contractFixture } from '../testing/fixtures';
import { createSupabaseChapterQuestionnaireRepository } from './chapterQuestionnaireRepository';

const mine = () =>
  contractFixture(chapterQuestionnaireMineSchema, {
    enabled: true,
    chapterId: CHAPTER_ID,
    chapter: {
      name: { en: 'Demo', bg: 'Демо' },
      schedule: null,
      venue: null,
      address: null,
      description: { en: '', bg: '' },
      foundedYear: null,
    },
    answered: false,
    answers: null,
    upcomingEvents: [],
  });

describe('chapter questionnaire adapter', () => {
  it('reads mine', async () => {
    const fake = createFakeSupabase({ rpc: { chapter_questionnaire_mine: mine() } });
    const result = await createSupabaseChapterQuestionnaireRepository(fake.deps).mine();
    expect(result.enabled).toBe(true);
    expect(fake.rpcCalls('chapter_questionnaire_mine')).toHaveLength(1);
  });

  it('saves as an audited write with the input as p_input', async () => {
    const fake = createFakeSupabase({ rpc: { chapter_questionnaire_save: mine() } });
    await createSupabaseChapterQuestionnaireRepository(fake.deps).save({
      ...emptyQuestionnaireInput(),
      meetingPlace: 'Hall',
    });
    const call = fake.rpcCalls('chapter_questionnaire_save')[0];
    expect(call?.args).toMatchObject({ p_input: { meetingPlace: 'Hall' } });
    expect(call?.args).toHaveProperty('p_request_id');
  });

  it('maps the field errors of a refused save', async () => {
    const fake = createFakeSupabase({
      rpc: {
        chapter_questionnaire_save: () =>
          fail({
            code: 'PT422',
            message: 'validation.invalidEmail',
            details: JSON.stringify({ contactEmail: 'invalid' }),
            hint: null,
          }),
      },
    });
    const error = await createSupabaseChapterQuestionnaireRepository(fake.deps)
      .save(emptyQuestionnaireInput())
      .catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ValidationError);
    expect((error as ValidationError).fieldErrors).toEqual({ contactEmail: 'validation.invalid' });
  });

  it('reads the overview and sends review marks and the switch as audited writes', async () => {
    const fake = createFakeSupabase({
      rpc: {
        chapter_questionnaire_overview: contractFixture(chapterQuestionnaireOverviewSchema, {
          enabled: true,
          items: [],
        }),
        chapter_questionnaire_mark_reviewed: contractFixture(chapterQuestionnaireReviewedSchema, {
          chapterId: CHAPTER_ID,
          reviewedAt: null,
        }),
        chapter_questionnaire_set_enabled: contractFixture(chapterQuestionnaireEnabledSchema, {
          enabled: true,
        }),
      },
    });
    const repo = createSupabaseChapterQuestionnaireRepository(fake.deps);
    await repo.overview();
    await repo.markReviewed(CHAPTER_ID, true);
    await repo.setEnabled(true);
    expect(fake.rpcCalls('chapter_questionnaire_mark_reviewed')[0]?.args).toMatchObject({
      p_chapter_id: CHAPTER_ID,
      p_reviewed: true,
    });
    expect(fake.rpcCalls('chapter_questionnaire_set_enabled')[0]?.args).toMatchObject({
      p_enabled: true,
    });
  });

  it('treats a malformed chapter id as not found without calling the database', async () => {
    const fake = createFakeSupabase({ rpc: {} });
    const repo = createSupabaseChapterQuestionnaireRepository(fake.deps);
    await expect(repo.review('not-a-uuid')).rejects.toBeInstanceOf(NotFoundError);
    await expect(repo.markReviewed('nope', true)).rejects.toBeInstanceOf(NotFoundError);
  });
});
