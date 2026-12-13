import { describe, expect, it } from 'vitest';

import { ForbiddenError } from '@/data/errors';
import { db } from '@/data/store';

import { signInAs } from '../testing';

import { createMockChapterRepository } from './chapterRepository';
import { createMockMemberRepository } from './memberRepository';

const members = createMockMemberRepository();
const chapters = createMockChapterRepository();

describe('member repository: directory candidates', () => {
  it('directory(ch-1) is the listed members, each once, with the leaders among them', async () => {
    signInAs('active_member');
    const entries = await members.directory('ch-1');
    const ids = entries.map((e) => e.id);
    expect(new Set(ids).size).toBe(ids.length);
    const detail = await chapters.get('ch-1');
    for (const leader of detail.leaders) {
      expect(ids.filter((id) => id === leader.id)).toHaveLength(1);
      expect(entries.find((e) => e.id === leader.id)?.isLeader).toBe(true);
    }
    expect(entries.slice(0, detail.leaders.length).every((e) => e.isLeader)).toBe(true);
  });

  it('hides opted-out, suspended and pending people but keeps allowMessages=false people', async () => {
    signInAs('active_member');
    const ids = (await members.directory('ch-1')).map((e) => e.id);
    expect(ids).not.toContain('u-s09');
    expect(ids).not.toContain('u-s10');
    expect(ids).not.toContain('u-s11');
    expect(ids).toContain('u-s05');
  });

  it('a chapter-assigned leader from another home chapter appears exactly once, in both lists', async () => {
    signInAs('national_coordinator');
    for (const chapter of await chapters.list()) {
      const entries = await members.directory(chapter.id);
      const ids = entries.map((e) => e.id);
      expect(new Set(ids).size).toBe(ids.length);
      const detail = await chapters.get(chapter.id);
      expect(detail.leaders.map((l) => l.id).every((id) => ids.includes(id))).toBe(true);
      for (const entry of entries) {
        const record = db.get('members', entry.id);
        if (record && record.chapterId !== chapter.id) {
          expect(ids.filter((id) => id === entry.id)).toHaveLength(1);
        }
      }
    }
  });

  it('members without photo consent have no avatar', async () => {
    signInAs('active_member');
    const photo = 'https://example.org/p.png';
    for (const id of ['u-s08', 'u-t03']) db.update('members', id, { avatarUrl: photo }, 'member');
    const entries = [...(await members.directory('ch-1'))];
    expect(entries.find((e) => e.id === 'u-s08')?.avatarUrl ?? null).toBeNull();
    expect(entries.find((e) => e.id === 'u-t03')?.avatarUrl ?? null).toBeNull();
  });

  it('never lists a parent, even with the stored flag on', async () => {
    signInAs('parent');
    const parentId = (await members.getMe()).userId;
    db.update(
      'members',
      parentId,
      (m) => ({ ...m, privacy: { ...m.privacy, showInDirectory: true } }),
      'member',
    );
    signInAs('active_member');
    const ids = (await members.directory('ch-1')).map((e) => e.id);
    expect(ids).not.toContain(parentId);
    expect((await chapters.get('ch-1')).leaders.map((l) => l.id)).not.toContain(parentId);
  });

  it('rejects a parent switching the directory on', async () => {
    signInAs('parent');
    await expect(
      members.updateOwnProfile({ privacy: { showInDirectory: true } }),
    ).rejects.toBeInstanceOf(ForbiddenError);
  });

  it('a parent cannot read the directory', async () => {
    signInAs('parent');
    await expect(members.directory('ch-1')).rejects.toBeInstanceOf(ForbiddenError);
  });
});
