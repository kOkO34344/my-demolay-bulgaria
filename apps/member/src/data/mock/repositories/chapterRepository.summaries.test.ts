import { describe, expect, it } from 'vitest';

import { ForbiddenError } from '@/data/errors';
import { db } from '@/data/store';

import { signInAs } from '../testing';

import { createMockChapterRepository } from './chapterRepository';

const chapters = createMockChapterRepository();

describe('chapter repository: summaries (chapter_summaries, alignment C5)', () => {
  it('are refused without chapter.directory.read, as the database refuses them', async () => {
    for (const persona of ['active_member', 'parent'] as const) {
      signInAs(persona);
      await expect(chapters.summaries()).rejects.toBeInstanceOf(ForbiddenError);
    }
  });

  it('chapter staff get the full values for their chapter, parents left out of the counts', async () => {
    signInAs('chapter_secretary');
    const [own, ...rest] = await chapters.summaries();
    expect(rest).toHaveLength(0);
    expect(own?.pendingApprovalCount).not.toBeNull();
    expect(own?.memberCount).toBeGreaterThanOrEqual(own?.activeMemberCount ?? 0);
    const nonParents = db.count(
      'members',
      (m) => m.chapterId === 'ch-1' && m.memberType !== 'parent',
    );
    expect(own?.memberCount).toBe(nonParents);
  });

  it('chapter details count active members only, for everyone (C4)', async () => {
    const activeInChapter = (): number =>
      db.count(
        'members',
        (m) => m.chapterId === 'ch-1' && db.get('users', m.userId)?.status === 'active',
      );
    signInAs('active_member');
    expect((await chapters.get('ch-1')).memberCount).toBe(activeInChapter());
    signInAs('chapter_secretary');
    expect((await chapters.get('ch-1')).memberCount).toBe(activeInChapter());
  });

  it('national roles get all five chapters with full values', async () => {
    signInAs('national_coordinator');
    const all = await chapters.summaries();
    expect(all).toHaveLength(5);
    expect(
      all.every((s) => s.pendingApprovalCount !== null && s.lastActivityAt !== undefined),
    ).toBe(true);
  });
});
