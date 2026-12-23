import { beforeEach, describe, expect, it } from 'vitest';

import { chapterScope } from '@/auth/scope';
import { ForbiddenError } from '@/data/errors';
import { createMockMinorRepository } from '@/data/mock/repositories/minorRepository';
import { signInAsCustom } from '@/data/mock/testing';
import { db } from '@/data/store';
import { renderWithProviders, screen } from '@/test';

import { childClaims, parentSignsUp, withoutSeededMinor } from '../minorTesting';
import { MinorReviewList } from './MinorReviewList';

/** A reviewer who verifies accounts in the child's chapter only; the parent lives elsewhere. */
async function pairAcrossChapters() {
  const { childId } = await childClaims('minor15', 'parent.fifteen@example.test');
  const { parentId } = await parentSignsUp(childId, 'parent.fifteen@example.test');
  const childChapter = db.require('members', childId, 'member').chapterId;
  const other = db.list('chapters').find((c) => c.id !== childChapter)!.id;
  db.update('members', parentId, (m) => ({ ...m, chapterId: other }));
  return { childId, childChapter };
}

describe('account.verify over both chapters', () => {
  beforeEach(withoutSeededMinor);

  it('disables the review with the reason when the parent’s chapter is out of reach', async () => {
    const { childChapter } = await pairAcrossChapters();
    renderWithProviders(<MinorReviewList />, {
      persona: null,
      grants: { roles: [{ role: 'nat_coord', scope: chapterScope(childChapter) }] },
    });
    const review = await screen.findByRole('button', { name: /^Review both: / });
    expect(review).toBeDisabled();
    expect(review).toHaveAccessibleDescription(/not in the parent's chapter/);
  });

  it('refuses the decision at the repository, whatever the screen shows', async () => {
    const { childId, childChapter } = await pairAcrossChapters();
    signInAsCustom({ roles: [{ role: 'nat_coord', scope: chapterScope(childChapter) }] });
    const minors = createMockMinorRepository();
    expect(
      await minors
        .decide({ childId, decision: 'reject', reason: 'Not in the family' })
        .catch((e: unknown) => e),
    ).toBeInstanceOf(ForbiddenError);
    expect(db.get('users', childId)?.status).toBe('pending');
  });
});
