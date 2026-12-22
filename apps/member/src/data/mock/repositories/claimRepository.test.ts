import { describe, expect, it } from 'vitest';

import { ConflictError, NotFoundError, ValidationError } from '@/data/errors';
import { DEMO_CLAIM_TOKENS } from '@/data/mock/seed';
import { db } from '@/data/store';
import type { SignupInput } from '@/domain';
import { clock } from '@/lib/clock';

import { auditEntries, signInAs, signInAsUser } from '../testing';
import { createMockClaimRepository } from './claimRepository';
import { createMockInvitationRepository } from './invitationRepository';
import { createMockSignupRepository } from './signupRepository';

const claims = createMockClaimRepository();
const signup = createMockSignupRepository();
const invitations = createMockInvitationRepository();

const yearsAgo = (years: number, extraDays = 0) => {
  const d = new Date(clock.now().getTime());
  d.setUTCFullYear(d.getUTCFullYear() - years);
  return new Date(d.getTime() - extraDays * 86_400_000).toISOString().slice(0, 10);
};

/** Signs up from a claim link the way a person would; returns the new user id and the status. */
async function claimWith(token: string, overrides: Partial<SignupInput> = {}) {
  db.setMeta('session', null);
  const ticket = await signup.start({
    memberType: 'active',
    firstName: 'Claimant',
    lastName: 'Example',
    email: '',
    phone: '+359 000 000 111',
    birthDate: yearsAgo(19),
    chapterId: '',
    demId: '',
    childDemId: null,
    password: 'Strong!Pass2026',
    consents: { privacy: true, terms: true, photo: true },
    invitationToken: token,
    ...overrides,
  });
  const result = await signup.verify({
    signupId: ticket.signupId,
    emailCode: ticket.simulatedEmailCode ?? '',
    phoneCode: ticket.simulatedPhoneCode ?? '',
  });
  return { ticket, result };
}

const personOf = (token: string) => {
  const invitation = db.list('invitations').find((i) => i.token === token)!;
  return db.require('personRecords', invitation.personId!, 'person');
};

describe('mock claim repository: the claim path end to end', () => {
  it('opens an adult at once, binds the record and keeps the audit free of personal data', async () => {
    const before = personOf(DEMO_CLAIM_TOKENS.adult);
    expect(before.claimedUserId).toBeNull();
    await claimWith(DEMO_CLAIM_TOKENS.adult);
    const after = personOf(DEMO_CLAIM_TOKENS.adult);
    expect(after.claimedUserId).toBeTruthy();
    expect(db.get('users', after.claimedUserId!)?.status).toBe('active');
    const [entry] = auditEntries('person.claimed', after.id);
    expect(entry).toBeDefined();
    expect(JSON.stringify(entry?.metadata)).not.toMatch(/@|\+359/);
    signInAsUser(after.claimedUserId!);
    const mine = await claims.mine();
    expect(mine?.claimState).toBe('claimed');
  });

  it('needs the birth date from a person who has none, and flags it self-declared', async () => {
    expect(personOf(DEMO_CLAIM_TOKENS.noBirthDate).birthDate).toBeNull();
    await claimWith(DEMO_CLAIM_TOKENS.noBirthDate, { birthDate: yearsAgo(25) });
    const after = personOf(DEMO_CLAIM_TOKENS.noBirthDate);
    expect(after.birthDate).toBe(yearsAgo(25));
    expect(after.birthDateSelfDeclared).toBe(true);
  });

  it('refuses a minor of 15 without a parent email and leaves the account pending with one', async () => {
    const refused = await claimWith(DEMO_CLAIM_TOKENS.minor15).catch((e: unknown) => e);
    expect(refused).toBeInstanceOf(ValidationError);
    await claimWith(DEMO_CLAIM_TOKENS.minor15, { parentEmail: 'parent.fifteen@example.test' });
    const person = personOf(DEMO_CLAIM_TOKENS.minor15);
    expect(db.get('users', person.claimedUserId!)?.status).toBe('pending');
    const parentInvites = db.list('invitations').filter((i) => i.kind === 'minor_claim');
    expect(parentInvites).toHaveLength(1);
    expect(parentInvites[0]?.email).toBe('parent.fifteen@example.test');
    // The child of 15 gives their own consents in one batch.
    const consents = db.require('members', person.claimedUserId!, 'member').private.consents;
    expect(consents.length).toBeGreaterThan(0);
    expect(new Set(consents.map((c) => c.batchId)).size).toBe(1);
    expect(consents.every((c) => !c.givenByUserId)).toBe(true);
  });

  it('writes no consent for a child of 13 and waits for the parent', async () => {
    await claimWith(DEMO_CLAIM_TOKENS.minor13, { parentEmail: 'parent.thirteen@example.test' });
    const person = personOf(DEMO_CLAIM_TOKENS.minor13);
    expect(db.get('users', person.claimedUserId!)?.status).toBe('pending');
    expect(db.require('members', person.claimedUserId!, 'member').private.consents).toEqual([]);
  });

  it('refuses a parent email equal to the member’s own', async () => {
    const result = await claimWith(DEMO_CLAIM_TOKENS.minor15, {
      parentEmail: db.list('invitations').find((i) => i.token === DEMO_CLAIM_TOKENS.minor15)!.email,
    }).catch((e: unknown) => e);
    expect(result).toBeInstanceOf(ValidationError);
  });

  it('does not let a claim link be used twice', async () => {
    await claimWith(DEMO_CLAIM_TOKENS.adult);
    const again = await claimWith(DEMO_CLAIM_TOKENS.adult).catch((e: unknown) => e);
    expect(again).toBeInstanceOf(Error);
    expect(
      await invitations.preview(DEMO_CLAIM_TOKENS.adult).catch((e: unknown) => e),
    ).toBeInstanceOf(NotFoundError);
  });
});

describe('mock claim repository: own record and enrichment', () => {
  it('has no record for an account that claimed nothing', async () => {
    signInAs('sysadmin');
    expect(await claims.mine()).toBeNull();
    expect(await claims.setStep('welcome' as never).catch((e: unknown) => e)).toBeInstanceOf(Error);
  });

  it('shows a claimed member their own record and never restricted data', async () => {
    signInAsUser('u-s04');
    const mine = await claims.mine();
    expect(mine).not.toBeNull();
    expect(JSON.stringify(mine)).not.toMatch(/Lodge Example|No answer|ledger/i);
  });

  it('confirms the record once, refusing a different birth date than the one on file', async () => {
    signInAsUser('u-s04');
    const member = db.require('members', 'u-s04', 'member');
    if (member.private.birthDate) {
      const other = member.private.birthDate === '2000-01-01' ? '2000-01-02' : '2000-01-01';
      expect(await claims.confirm({ birthDate: other }).catch((e: unknown) => e)).toBeInstanceOf(
        ConflictError,
      );
    }
    const confirmed = await claims.confirm({ corrections: 'Fix my surname' });
    expect(confirmed.corrections).toBe('Fix my surname');
  });

  it('saves enrichment answers, then skipping later keeps them, and skipping first records the skip', async () => {
    signInAsUser('u-s04');
    expect((await claims.enrichment())?.completedAt).toBeTruthy();
    db.remove('memberEnrichment', 'u-s04');
    expect(await claims.enrichment()).toBeNull();
    await claims.skipEnrichment();
    expect((await claims.enrichment())?.skippedAt).toBeTruthy();
    const saved = await claims.submitEnrichment({
      interestsText: 'Invented answer: chess, board games and long walks near Exampleville.',
      studyWorkField: 'Invented answer: studying mechanical engineering at Example University.',
      skillsToDevelop: null,
      preferredEventType: null,
      socialMedia: [],
    });
    expect(saved.completedAt).toBeTruthy();
    expect(saved.skippedAt).toBeNull();
    await claims.skipEnrichment();
    expect((await claims.enrichment())?.completedAt).toBeTruthy();
    expect(auditEntries('enrichment.viewed')).toHaveLength(0);
  });
});
