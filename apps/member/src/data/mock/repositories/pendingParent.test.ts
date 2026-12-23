import { describe, expect, it } from 'vitest';

import { ForbiddenError, NotFoundError, UnauthorizedError } from '@/data/errors';
import { DEMO_CLAIM_TOKENS } from '@/data/mock/seed';
import { db } from '@/data/store';
import type { SignupInput } from '@/domain';

import { signInAs, signInAsUser } from '../testing';
import { createMockAuthRepository } from './authRepository';
import { createMockMemberRepository } from './memberRepository';
import { createMockMinorRepository } from './minorRepository';
import { pendingParentAwaitsConsent } from '../services/minors';
import { createMockSignupRepository } from './signupRepository';

const auth = createMockAuthRepository();
const members = createMockMemberRepository();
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

const PASSWORD = 'Strong!Pass2026';

async function login(parentId: string) {
  const credential = db.require('credentials', parentId, 'credential');
  return auth.login({ username: credential.username, password: PASSWORD, remember: false });
}

describe('a pending parent of a child under 14 (restricted session)', () => {
  it('signs in, reads only their own profile and the child, and gives the consent', async () => {
    const { userId, parentId } = await childWithParent(
      DEMO_CLAIM_TOKENS.minor13,
      'parent.thirteen@example.test',
    );
    expect(db.get('users', parentId)?.status).toBe('pending');

    const session = await login(parentId);
    expect(session.subject).toMatchObject({ accountStatus: 'pending', memberType: 'parent' });
    expect(session.subject.roles).toEqual([]);
    expect(await auth.getSession()).toMatchObject({ user: { id: parentId } });

    const me = await members.getMe();
    expect(me.userId).toBe(parentId);
    expect(me.linkedMembers).toEqual([
      expect.objectContaining({ id: userId, parentConsent: 'needed' }),
    ]);

    await minors.giveParentConsent(userId);
    expect((await members.getMe()).linkedMembers[0]?.parentConsent).toBe('given');
    // The account stays pending: the administrator opens it.
    expect(db.get('users', parentId)?.status).toBe('pending');
    expect(await auth.getSession()).not.toBeNull();
  });

  it('is refused every other call that needs an active account', async () => {
    const { parentId } = await childWithParent(
      DEMO_CLAIM_TOKENS.minor13,
      'parent.thirteen@example.test',
    );
    await login(parentId);
    expect(await minors.list().catch((e: unknown) => e)).toBeInstanceOf(UnauthorizedError);
    expect(await members.updateOwnProfile({ bio: 'x' }).catch((e: unknown) => e)).toBeInstanceOf(
      Error,
    );
  });

  it('is refused sign-in when the child is 14 or older', async () => {
    const { parentId } = await childWithParent(
      DEMO_CLAIM_TOKENS.minor15,
      'parent.fifteen@example.test',
    );
    expect(db.get('users', parentId)?.status).toBe('pending');
    const error = await login(parentId).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ForbiddenError);
    expect((error as ForbiddenError).reason).toBe('account_pending');
  });

  it('is refused sign-in when the child is no longer pending', async () => {
    const { userId, parentId } = await childWithParent(
      DEMO_CLAIM_TOKENS.minor13,
      'parent.thirteen@example.test',
    );
    db.update('users', userId, { status: 'active' }, 'user');
    await expect(login(parentId)).rejects.toMatchObject({ reason: 'account_pending' });
  });

  it('keeps the refusal for a pending account that is not a parent', async () => {
    db.update('users', 'u-member', { status: 'pending' });
    await expect(
      auth.login({ username: 'member.demo', password: 'Demo!Member2026', remember: false }),
    ).rejects.toMatchObject({ reason: 'account_pending' });
  });

  it('gets the ordinary session once the administrator approves both accounts', async () => {
    const { userId, parentId } = await childWithParent(
      DEMO_CLAIM_TOKENS.minor13,
      'parent.thirteen@example.test',
    );
    await login(parentId);
    await minors.giveParentConsent(userId);
    signInAs('sysadmin');
    await minors.decide({ childId: userId, decision: 'approve' });
    await login(parentId);
    const session = await auth.getSession();
    expect(session?.subject.accountStatus).toBe('active');
  });

  it('gives a self-signup parent that only types the child DeM ID no session, no child and no consent', async () => {
    // The child claims and names a parent address, but that parent has not signed up.
    const invitation = db.list('invitations').find((i) => i.token === DEMO_CLAIM_TOKENS.minor13)!;
    const person = db.require('personRecords', invitation.personId!, 'person');
    await signUpWith(DEMO_CLAIM_TOKENS.minor13, {
      birthDate: person.birthDate!,
      parentEmail: 'parent.real@example.test',
    });
    const child = childOf(DEMO_CLAIM_TOKENS.minor13);
    // Another account signs up as a parent without any invitation and types the child's DeM ID (SQL: rank 3, untrusted).
    await signUpWith('', {
      memberType: 'parent',
      firstName: 'Forger',
      lastName: 'Example',
      email: 'forger@example.test',
      chapterId: child.person.chapterId ?? '',
      birthDate: '1980-01-01',
      demId: '',
      childDemId: child.person.demId ?? '',
    });
    const forger = db.find('members', (m) => m.private.email === 'forger@example.test')[0]!;
    expect(db.get('users', forger.userId)?.status).toBe('pending');
    expect(pendingParentAwaitsConsent(forger.userId)).toBe(false);
    const error = await login(forger.userId).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ForbiddenError);
    expect((error as ForbiddenError).reason).toBe('account_pending');
    // Even with a session forced open, the child stays out of reach.
    signInAsUser(forger.userId);
    expect(await minors.giveParentConsent(child.userId).catch((e: unknown) => e)).toBeInstanceOf(
      NotFoundError,
    );
    expect(db.require('members', child.userId, 'member').private.consents).not.toContainEqual(
      expect.objectContaining({ givenByUserId: forger.userId }),
    );
  });
  it('trusts a pending parent of a pending self-signup child once an administrator links them', async () => {
    // A 13-year-old signs up with no invitation: no person record, no parent address.
    db.setMeta('session', null);
    const childDemId = 'SS-MOCK13';
    const born = new Date().getUTCFullYear() - 13;
    await signUpWith('', {
      firstName: 'Selfsignup',
      lastName: 'Child',
      email: 'self.child@example.test',
      chapterId: 'ch-1',
      birthDate: `${born}-01-02`,
      demId: childDemId,
    });
    await signUpWith('', {
      memberType: 'parent',
      firstName: 'Linked',
      lastName: 'Guardian',
      email: 'linked.guardian@example.test',
      chapterId: 'ch-1',
      birthDate: '1980-01-01',
      demId: '',
      childDemId,
    });
    const child = db.find('members', (m) => m.private.email === 'self.child@example.test')[0]!;
    const parent = db.find(
      'members',
      (m) => m.private.email === 'linked.guardian@example.test',
    )[0]!;
    expect(db.get('users', child.userId)?.status).toBe('pending');

    // The DeM ID the parent typed is not trusted.
    expect(pendingParentAwaitsConsent(parent.userId)).toBe(false);
    await expect(login(parent.userId)).rejects.toMatchObject({ reason: 'account_pending' });

    // The administrator links them.
    signInAs('sysadmin');
    await minors.linkParent(parent.userId, child.userId);
    await minors.linkParent(parent.userId, child.userId);
    expect(db.get('members', parent.userId)?.linkedMemberIds).toEqual([child.userId]);
    expect(pendingParentAwaitsConsent(parent.userId)).toBe(true);

    const session = await login(parent.userId);
    expect(session.subject).toMatchObject({ accountStatus: 'pending', memberType: 'parent' });
    expect((await members.getMe()).linkedMembers).toEqual([
      expect.objectContaining({ id: child.userId, parentConsent: 'needed' }),
    ]);
    await minors.giveParentConsent(child.userId);

    signInAs('sysadmin');
    await minors.decide({ childId: child.userId, decision: 'approve' });
    expect(db.get('users', child.userId)?.status).toBe('active');
    expect(db.get('users', parent.userId)?.status).toBe('active');
    expect(db.get('members', parent.userId)?.linkedMemberIds).toEqual([child.userId]);
  });
});
