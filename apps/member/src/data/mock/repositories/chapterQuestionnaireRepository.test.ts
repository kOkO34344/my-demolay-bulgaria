import { describe, expect, it } from 'vitest';

import { ConflictError, ForbiddenError, ValidationError } from '@/data/errors';
import { db } from '@/data/store';
import { emptyQuestionnaireInput } from '@/domain/rules';

import { signInAs } from '../testing';
import { createMockChapterQuestionnaireRepository } from './chapterQuestionnaireRepository';

const repo = createMockChapterQuestionnaireRepository();

function switchOn() {
  signInAs('sysadmin');
  return repo.setEnabled(true);
}

describe('mock chapter questionnaire repository', () => {
  it('is off by default and refuses answers while off', async () => {
    signInAs('active_member');
    expect((await repo.mine()).enabled).toBe(false);
    await expect(repo.save(emptyQuestionnaireInput())).rejects.toBeInstanceOf(ConflictError);
  });

  it('shows what the app knows and lets a member answer, edit and keep one answer', async () => {
    await switchOn();
    signInAs('active_member');
    const before = await repo.mine();
    expect(before).toMatchObject({ enabled: true, answered: false, chapterId: 'ch-1' });
    expect(before.chapter?.name.en).toBeTruthy();

    const saved = await repo.save({ ...emptyQuestionnaireInput(), meetingPlace: '  Hall  ' });
    expect(saved.answered).toBe(true);
    expect(saved.answers?.meetingPlace).toBe('Hall');
    await repo.save({ ...emptyQuestionnaireInput(), meetingPlace: 'Other hall' });
    expect(db.list('questionnaireResponses').filter((r) => r.userId === 'u-member')).toHaveLength(
      1,
    );
    expect((await repo.mine()).answers?.meetingPlace).toBe('Other hall');
  });

  it('refuses bad answers with field errors and writes the audit entry without free text', async () => {
    await switchOn();
    signInAs('active_member');
    const error = await repo
      .save({ ...emptyQuestionnaireInput(), contactEmail: 'nope' })
      .catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ValidationError);
    expect((error as ValidationError).fieldErrors).toEqual({
      contactEmail: 'validation.invalidEmail',
    });
    await repo.save({ ...emptyQuestionnaireInput(), generalNote: 'secret words' });
    const entry = db
      .list('auditLog')
      .filter((a) => a.action === 'chapter_questionnaire.saved')
      .at(-1);
    expect(entry?.metadata).toEqual({ fields: ['generalNote'] });
    expect(JSON.stringify(entry)).not.toContain('secret words');
  });

  it('keeps the review to the administrator', async () => {
    signInAs('chapter_secretary');
    await expect(repo.overview()).rejects.toBeInstanceOf(ForbiddenError);
    await expect(repo.review('ch-1')).rejects.toBeInstanceOf(ForbiddenError);
    await expect(repo.setEnabled(true)).rejects.toBeInstanceOf(ForbiddenError);
    await expect(repo.markReviewed('ch-1', true)).rejects.toBeInstanceOf(ForbiddenError);
  });

  it('lets the administrator see every answer, mark a chapter reviewed and see it need review again', async () => {
    signInAs('sysadmin');
    const overview = await repo.overview();
    const first = overview.items.find((i) => i.chapterId === 'ch-1');
    expect(first?.answerCount).toBeGreaterThanOrEqual(2);
    expect(first?.needsReview).toBe(true);
    const review = await repo.review('ch-1');
    expect(review.answers.length).toBe(first?.answerCount);
    expect(review.answers[0]?.respondent.en).toBeTruthy();

    await repo.markReviewed('ch-1', true);
    expect((await repo.overview()).items.find((i) => i.chapterId === 'ch-1')?.needsReview).toBe(
      false,
    );
    await repo.setEnabled(true);
    signInAs('active_member');
    await repo.save({ ...emptyQuestionnaireInput(), generalNote: 'later' });
    signInAs('sysadmin');
    expect((await repo.overview()).items.find((i) => i.chapterId === 'ch-1')?.needsReview).toBe(
      true,
    );
    await repo.markReviewed('ch-1', false);
    expect((await repo.review('ch-1')).reviewedAt).toBeNull();
  });
});
