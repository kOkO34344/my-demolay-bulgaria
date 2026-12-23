import { describe, expect, it } from 'vitest';

import { toCurrentMember } from '@/data/mock/services/views';
import { db } from '@/data/store';

import { childClaims, parentSignsUp } from './minorTesting';

describe('a parent waiting for approval', () => {
  it('sees the child they signed up for, by name only, before the review', async () => {
    const { childId } = await childClaims('minor13', 'parent.thirteen@example.test');
    const { parentId } = await parentSignsUp(childId, 'parent.thirteen@example.test');
    const parent = db.require('members', parentId, 'member');
    expect(parent.linkedMemberIds).not.toContain(childId);
    const view = toCurrentMember(parent);
    expect(view.linkedMembers.map((c) => c.id)).toEqual([childId]);
    expect(Object.keys(view.linkedMembers[0]!).sort()).toEqual(['displayName', 'id']);
  });

  it('leaves a rejected child’s person record in place and claimable', async () => {
    const { childId } = await childClaims('minor15', 'parent.fifteen@example.test');
    const before = db.find('personRecords', (p) => p.claimedUserId === childId);
    expect(before).toHaveLength(1);
    const { eraseSignup } = await import('@/data/mock/services/minors');
    eraseSignup(childId);
    const person = db.require('personRecords', before[0]!.id, 'person');
    expect(person.claimedUserId).toBeNull();
    expect(person.claimedAt).toBeNull();
    expect(person.demId).toBe(before[0]!.demId);
  });
});
