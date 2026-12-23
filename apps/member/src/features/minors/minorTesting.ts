/* eslint-disable no-restricted-imports -- test support: it signs people up through the mock repository */
import { DEMO_CLAIM_TOKENS } from '@/data/mock/seed';
import { createMockSignupRepository } from '@/data/mock/repositories/signupRepository';
import { eraseSignup } from '@/data/mock/services/minors';
import { db } from '@/data/store';
import type { SignupInput } from '@/domain';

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
  db.setMeta('session', null);
}

/** A pre-loaded child (fictional) claims with a parent email; returns the child's user id. */
export async function childClaims(
  kind: 'minor15' | 'minor13',
  parentEmail: string,
): Promise<{ childId: string }> {
  const token = DEMO_CLAIM_TOKENS[kind];
  const invitation = db.list('invitations').find((i) => i.token === token)!;
  const person = db.require('personRecords', invitation.personId!, 'person');
  await signUpWith(token, { birthDate: person.birthDate ?? '2011-01-01', parentEmail });
  const claimed = db.require('personRecords', person.id, 'person');
  return { childId: claimed.claimedUserId! };
}

/** The parent opens the emailed link and creates an account for the child. */
export async function parentSignsUp(
  childId: string,
  parentEmail: string,
  name = { firstName: 'Parent', lastName: 'Example' },
): Promise<{ parentId: string }> {
  const link = db
    .list('invitations')
    .find((i) => i.kind === 'minor_claim' && i.email === parentEmail)!;
  const child = db.require('members', childId, 'member');
  const person = db.find('personRecords', (p) => p.claimedUserId === childId)[0];
  await signUpWith(link.token, {
    memberType: 'parent',
    ...name,
    birthDate: '1980-01-01',
    childDemId: person?.demId ?? child.demId ?? '',
  });
  const parent = db.find('members', (m) => m.private.email === parentEmail)[0]!;
  return { parentId: parent.userId };
}

/**
 * The demo seed holds one pending self-signup minor (Lyubomir, `u-s11`, no parent). The review list shows him, so a
 * test that counts cards starts without him.
 */
export function withoutSeededMinor(): void {
  eraseSignup('u-s11');
}
