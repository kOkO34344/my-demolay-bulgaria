import { describe, expect, it } from 'vitest';

import { signInAs } from '../testing';

import { createMockChapterRepository } from './chapterRepository';

const chapters = createMockChapterRepository();

describe('chapter repository: reduced summaries', () => {
  it('ordinary members get no pending count or last activity, and total equals active', async () => {
    signInAs('active_member');
    const [own, ...rest] = await chapters.summaries();
    expect(rest).toHaveLength(0);
    expect(own?.pendingApprovalCount).toBeNull();
    expect(own?.lastActivityAt).toBeNull();
    expect(own?.publishedAnnouncementCount30d).toBeNull();
    expect(own?.memberCount).toBe(own?.activeMemberCount);
    expect(own?.leaderCount).toBeGreaterThan(0);
    const detail = await chapters.get('ch-1');
    expect(detail.memberCount).toBe(own?.activeMemberCount);
  });

  it('chapter staff get the full values for their chapter', async () => {
    signInAs('chapter_secretary');
    const [own] = await chapters.summaries();
    expect(own?.pendingApprovalCount).not.toBeNull();
    expect(own?.memberCount).toBeGreaterThan(own?.activeMemberCount ?? 0);
    const detail = await chapters.get('ch-1');
    expect(detail.memberCount).toBe(own?.memberCount);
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
