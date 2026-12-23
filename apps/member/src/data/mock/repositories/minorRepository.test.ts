import { describe, expect, it } from 'vitest';

import { ConflictError, ForbiddenError, NotFoundError, ValidationError } from '@/data/errors';
import { DEMO_CLAIM_TOKENS } from '@/data/mock/seed';
import { db } from '@/data/store';
import type { SignupInput } from '@/domain';

import { auditEntries, signInAs, signInAsUser } from '../testing';
import { createMockMinorRepository } from './minorRepository';
import { createMockSignupRepository } from './signupRepository';

const minors = createMockMinorRepository();
const signup = createMockSignupRepository();

async function signUpWith(token: string, overrides: Partial<SignupInput> = {}) {
  db.setMeta('session', null);
  const ticket = await signup.start({
    memberType: 'active',
    firstName: 'Example',
    lastName: 'Person',
    email: '',
    phone: '+359 000 000 222',
    birthDate: '2000-01-01',
    chapterId: '',
    demId: '',
    childDemId: null,
    password: 'Strong!Pass2026',
    consents: { privacy: true, terms: true, photo: true },
    invitationToken: token,
    ...overrides,
  });
  await signup.verify({
    signupId: ticket.signupId,
    emailCode: ticket.simulatedEmailCode ?? '',
    phoneCode: ticket.simulatedPhoneCode ?? '',
  });
}

const childOf = (token: string) => {
  const invitation = db.list('invitations').find((i) => i.token === token)!;
  const person = db.require('personRecords', invitation.personId!, 'person');
  return { person, userId: person.claimedUserId! };
};

/** A child claims with a parent email; the parent signs up from the parent link. */
async function childWithParent(token: string, parentEmail: string) {
  const person = db.list('invitations').find((i) => i.token === token)!;
  const birth = db.require('personRecords', person.personId!, 'person').birthDate!;
  await signUpWith(token, { birthDate: birth, parentEmail });
  const child = childOf(token);
  const link = db
    .list('invitations')
    .find((i) => i.kind === 'minor_claim' && i.email === parentEmail)!;
  await signUpWith(link.token, {
    memberType: 'parent',
    firstName: 'Parent',
    lastName: 'Example',
    birthDate: '1980-01-01',
    childDemId: child.person.demId ?? '',
  });
  const parentId = db.find('members', (m) => m.private.email === parentEmail)[0]!.userId;
  return { ...child, parentId };
}

describe('mock minor repository', () => {
  it('is for officers who may verify accounts, not ordinary members', async () => {
    signInAs('active_member');
    expect(await minors.list().catch((e: unknown) => e)).toBeInstanceOf(ForbiddenError);
  });

  it('lists a pending minor and the parent as numbers and a domain, never an address', async () => {
    await childWithParent(DEMO_CLAIM_TOKENS.minor15, 'parent.fifteen@example.test');
    signInAs('sysadmin');
    const items = await minors.list();
    expect(items.length).toBeGreaterThan(0);
    expect(JSON.stringify(items)).not.toMatch(/parent\.fifteen@/);
  });

  it('lists a self-signup minor with no parent (the demo seed holds one), as waiting for a parent', async () => {
    signInAs('sysadmin');
    const item = (await minors.list()).find((i) => i.childId === 'u-s11');
    expect(item).toMatchObject({ childAge: 14, status: 'waiting_parent', parentId: null });
    const refused = await minors
      .decide({ childId: 'u-s11', decision: 'approve' })
      .catch((e: unknown) => e);
    expect(refused).toBeInstanceOf(ConflictError);
    expect(db.get('users', 'u-s11')?.status).toBe('pending');
  });

  it('keeps a child of 13 pending until the parent consents, then approves both', async () => {
    const { userId, parentId } = await childWithParent(
      DEMO_CLAIM_TOKENS.minor13,
      'parent.thirteen@example.test',
    );
    signInAs('sysadmin');
    expect(
      await minors.decide({ childId: userId, decision: 'approve' }).catch((e: unknown) => e),
    ).toBeInstanceOf(ConflictError);
    expect(db.get('users', userId)?.status).toBe('pending');

    signInAsUser(parentId);
    await minors.giveParentConsent(userId);
    const consents = db.require('members', userId, 'member').private.consents;
    expect(consents.length).toBeGreaterThan(0);
    expect(new Set(consents.map((c) => c.batchId)).size).toBe(1);
    expect(consents.every((c) => c.givenByUserId === parentId)).toBe(true);
    expect(JSON.stringify(auditEntries('parent.consent_given', userId)[0]?.metadata)).not.toMatch(
      /@/,
    );

    signInAs('sysadmin');
    const decided = await minors.decide({ childId: userId, decision: 'approve' });
    expect(decided.status).toBe('approved');
    expect(db.get('users', userId)?.status).toBe('active');
    expect(db.get('users', parentId)?.status).toBe('active');
    expect(auditEntries('minor.review_approved', userId)).toHaveLength(1);
  });

  it('refuses consent from someone who is not the linked parent', async () => {
    const { userId } = await childWithParent(
      DEMO_CLAIM_TOKENS.minor13,
      'parent.thirteen@example.test',
    );
    signInAs('sysadmin');
    expect(await minors.giveParentConsent(userId).catch((e: unknown) => e)).toBeInstanceOf(
      ForbiddenError,
    );
  });

  it('rejects a minor and erases the pending accounts, with an audit row', async () => {
    const { userId, parentId } = await childWithParent(
      DEMO_CLAIM_TOKENS.minor15,
      'parent.fifteen@example.test',
    );
    signInAs('sysadmin');
    const rejected = await minors.decide({
      childId: userId,
      decision: 'reject',
      reason: 'Not a member of the family',
    });
    expect(rejected.status).toBe('rejected');
    expect(db.get('users', userId)).toBeUndefined();
    expect(db.get('users', parentId)).toBeUndefined();
    expect(auditEntries('minor.review_rejected')).toHaveLength(1);
    expect(
      await minors
        .decide({ childId: userId, decision: 'reject', reason: 'Not a member of the family' })
        .catch((e: unknown) => e),
    ).toBeInstanceOf(NotFoundError);
  });

  it('refuses a malformed decision before any write', async () => {
    signInAs('sysadmin');
    expect(
      await minors.decide({ childId: '', decision: 'maybe' } as never).catch((e: unknown) => e),
    ).toBeInstanceOf(ValidationError);
  });

  it('links an existing parent to a pending child and audits a count only', async () => {
    const { userId } = await childWithParent(
      DEMO_CLAIM_TOKENS.minor15,
      'parent.fifteen@example.test',
    );
    signInAs('sysadmin');
    const parent = db
      .list('members')
      .find((m) => m.memberType === 'parent' && db.get('users', m.userId)?.status === 'active')!;
    await minors.linkParent(parent.userId, userId);
    expect(db.require('members', parent.userId, 'member').linkedMemberIds).toContain(userId);
    expect(auditEntries('parent.linked', userId)[0]?.metadata).toEqual({ count: 1 });
    expect(await minors.linkParent('nobody', userId).catch((e: unknown) => e)).toBeInstanceOf(
      NotFoundError,
    );
  });
});
