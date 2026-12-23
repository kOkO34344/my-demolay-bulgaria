import { describe, expect, it } from 'vitest';

import { createMockMinorRepository } from '@/data/mock/repositories/minorRepository';
import { signInAsUser } from '@/data/mock/testing';
import { toCurrentMember } from '@/data/mock/services/views';
import { NotFoundError } from '@/data/errors';
import { db } from '@/data/store';

import { childClaims, parentSignsUp } from './minorTesting';

describe('a parent waiting for approval', () => {
  it('sees the child they signed up for, by name and a consent flag only, before the review', async () => {
    const { childId } = await childClaims('minor13', 'parent.thirteen@example.test');
    const { parentId } = await parentSignsUp(childId, 'parent.thirteen@example.test');
    const parent = db.require('members', parentId, 'member');
    expect(parent.linkedMemberIds).not.toContain(childId);
    const view = toCurrentMember(parent);
    expect(view.linkedMembers.map((c) => c.id)).toEqual([childId]);
    expect(Object.keys(view.linkedMembers[0]!).sort()).toEqual([
      'displayName',
      'id',
      'parentConsent',
    ]);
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

  it('may not give the consent for a child that is another parent’s', async () => {
    const first = await childClaims('minor13', 'parent.thirteen@example.test');
    const { parentId } = await parentSignsUp(first.childId, 'parent.thirteen@example.test');
    const second = await childClaims('minor15', 'parent.fifteen@example.test');
    signInAsUser(parentId);
    const minors = createMockMinorRepository();
    expect(await minors.giveParentConsent(second.childId).catch((e: unknown) => e)).toBeInstanceOf(
      NotFoundError,
    );
    await minors.giveParentConsent(first.childId);
    expect(
      db.require('members', first.childId, 'member').private.consents.some((c) => c.givenByUserId),
    ).toBe(true);
  });
});
