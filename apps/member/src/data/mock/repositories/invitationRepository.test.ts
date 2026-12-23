import { describe, expect, it } from 'vitest';

import { ConflictError, ForbiddenError, NotFoundError } from '@/data/errors';
import { db } from '@/data/store';
import type { InvitationInput, SignupInput } from '@/domain';
import { clock, setClock } from '@/lib/clock';

import { auditEntries, notificationsOf, signInAs } from '../testing';
import { createMockInvitationRepository } from './invitationRepository';
import { createMockSignupRepository } from './signupRepository';

const invitations = createMockInvitationRepository();
const signup = createMockSignupRepository();

const bornYearsAgo = (years: number) => `${clock.now().getUTCFullYear() - years}-01-15`;

function invite(overrides: Partial<InvitationInput> = {}) {
  return invitations.create({
    email: 'Boyan.Iliev@Example.org',
    firstName: 'Boyan',
    lastName: 'Iliev',
    memberType: 'active',
    chapterId: 'ch-1',
    demId: 'dem-bg-30001',
    childDemId: null,
    ...overrides,
  });
}

/** The link token of a created or renewed invitation (it exists only there). */
const tokenOf = (view: { token?: string }): string => view.token ?? '';

/**
 * Signs out and completes the signup from an invitation link the way a person would: the type,
 * email and chapter are not in the form, and the names and DeM IDs are typed. Returns the result.
 */
async function acceptWith(token: string, overrides: Partial<SignupInput> = {}) {
  const session = db.getMeta('session');
  db.setMeta('session', null);
  const ticket = await signup.start({
    memberType: 'active',
    firstName: 'Boyan',
    lastName: 'Iliev',
    email: '',
    phone: '+359 888 222 333',
    birthDate: bornYearsAgo(19),
    chapterId: '',
    demId: 'dem-bg-30001',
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
  db.setMeta('session', session);
  return { ticket, result };
}

const userByEmail = (email: string) =>
  db.find('credentials', (c) => c.username === email)[0]?.id ?? '';

describe('mock invitation repository', () => {
  it('lets roster managers and account approvers invite, not ordinary members', async () => {
    signInAs('active_member');
    expect(await invite().catch((e: unknown) => e)).toBeInstanceOf(ForbiddenError);
    signInAs('chapter_secretary');
    // A Secretary invites to their own chapter only.
    expect(await invite({ chapterId: 'ch-2' }).catch((e: unknown) => e)).toBeInstanceOf(
      ForbiddenError,
    );
    const view = await invite();
    expect(view).toMatchObject({
      email: 'boyan.iliev@example.org',
      demId: 'DEM-BG-30001',
      status: 'pending',
      preApproved: false,
    });
    expect(view.link).toBe(`/invite/${tokenOf(view)}`);
    expect(tokenOf(view)).toMatch(/^[0-9a-f]{32}$/);
    expect(auditEntries('invitation.created', view.id)).toHaveLength(1);
  });

  it('refuses existing members and a second open invitation', async () => {
    signInAs('national_coordinator');
    const existing = db.get('members', 'u-member')?.private.email ?? '';
    expect(await invite({ email: existing }).catch((e: unknown) => e)).toMatchObject({
      reasonKey: 'invitations.errors.alreadyMember',
    });
    await invite();
    const again = await invite().catch((e: unknown) => e);
    expect(again).toBeInstanceOf(ConflictError);
    expect(again).toMatchObject({ reasonKey: 'invitations.errors.alreadyInvited' });
  });

  it('previews a live link with six fields and nothing about the invitee (logic bug 8, row S2)', async () => {
    signInAs('national_coordinator');
    const view = await invite();
    db.setMeta('session', null);
    const preview = await invitations.preview(tokenOf(view));
    expect(Object.keys(preview).sort()).toEqual([
      'chapterName',
      'emailHint',
      'expiresAt',
      'firstName',
      'inviterName',
      'isMinor',
      'kind',
      'memberType',
      'needsBirthDate',
      'requiresParentEmail',
      'underParentConsentAge',
      'valid',
    ]);
    // A staff link names nobody: the claim-only fields are empty.
    expect(preview).toMatchObject({ kind: 'staff', firstName: null, isMinor: false });
    expect(preview).toMatchObject({
      valid: true,
      memberType: 'active',
      emailHint: 'b***@example.org',
    });
    expect(JSON.stringify(preview)).not.toMatch(/Boyan|Iliev|30001|boyan|ch-1/i);
  });

  it('does not preview a revoked or an expired link', async () => {
    signInAs('national_coordinator');
    const view = await invite();
    await invitations.revoke(view.id);
    expect(await invitations.preview(tokenOf(view)).catch((e: unknown) => e)).toBeInstanceOf(
      NotFoundError,
    );
    const second = await invite({ email: 'second@example.org', demId: 'dem-bg-30002' });
    setClock(new Date(Date.parse(second.expiresAt) + 1000));
    expect((await invitations.list()).find((i) => i.id === second.id)?.status).toBe('expired');
    expect(await invitations.preview(tokenOf(second)).catch((e: unknown) => e)).toBeInstanceOf(
      NotFoundError,
    );
  });

  it('keeps the token and the link out of the list; only create and resend return them (row S4)', async () => {
    signInAs('national_coordinator');
    const view = await invite();
    expect(view.token).toBeDefined();
    const listed = (await invitations.list()).find((i) => i.id === view.id);
    expect(listed).toBeDefined();
    expect(listed).not.toHaveProperty('token');
    expect(listed).not.toHaveProperty('link');
    const revoked = await invitations.revoke(view.id);
    expect(revoked).not.toHaveProperty('token');
  });

  it('sends a new link that replaces the old one (row S4)', async () => {
    signInAs('chapter_secretary');
    const view = await invite();
    const renewed = await invitations.resend(view.id);
    expect(tokenOf(renewed)).toMatch(/^[0-9a-f]{32}$/);
    expect(tokenOf(renewed)).not.toBe(tokenOf(view));
    expect(renewed.link).toBe(`/invite/${tokenOf(renewed)}`);
    expect(auditEntries('invitation.resent', view.id)).toHaveLength(1);
    db.setMeta('session', null);
    expect(await invitations.preview(tokenOf(view)).catch((e: unknown) => e)).toBeInstanceOf(
      NotFoundError,
    );
    expect(await invitations.preview(tokenOf(renewed))).toMatchObject({ valid: true });
  });

  it('resends only open invitations in the inviter’s scope', async () => {
    signInAs('chapter_secretary');
    const view = await invite();
    await invitations.revoke(view.id);
    expect(await invitations.resend(view.id).catch((e: unknown) => e)).toMatchObject({
      reasonKey: 'invitations.errors.notPending',
    });
    signInAs('national_coordinator');
    const other = await invite({ email: 'other@example.org', demId: 'dem-bg-30003' });
    signInAs('chapter_secretary');
    expect(await invitations.resend(other.id)).toBeDefined();
    signInAs('active_member');
    expect(await invitations.resend(other.id).catch((e: unknown) => e)).toBeInstanceOf(
      NotFoundError,
    );
  });

  it('opens the account at once when the inviter may approve accounts', async () => {
    signInAs('national_coordinator');
    const view = await invite();
    const { ticket, result } = await acceptWith(tokenOf(view));
    // The email code is required also for an invitation (row S1).
    expect(ticket.simulatedEmailCode).toMatch(/^\d{6}$/);
    expect(result).toEqual({ status: 'active', username: 'boyan.iliev@example.org' });
    const userId = userByEmail('boyan.iliev@example.org');
    expect(db.get('users', userId)?.status).toBe('active');
    expect(db.get('members', userId)?.demId).toBe('DEM-BG-30001');
    expect(db.get('invitations', view.id)).toMatchObject({
      status: 'accepted',
      acceptedUserId: userId,
    });
    expect(auditEntries('account.approved', userId)[0]?.metadata).toMatchObject({
      via: 'invitation',
    });
    expect(notificationsOf('u-national-officer')[0]?.title).toMatchObject({
      key: 'messages.notifications.invitationAccepted.title',
    });
  });

  it('sends an officer’s invitation to the verification queue', async () => {
    signInAs('chapter_secretary');
    const view = await invite();
    const { result } = await acceptWith(tokenOf(view));
    expect(result.status).toBe('pending_verification');
    const userId = userByEmail('boyan.iliev@example.org');
    expect(db.get('signupRequests', userId)).toMatchObject({ invitedBy: 'u-officer' });
  });

  it('takes email, type, chapter and DeM IDs from the invitation, never from the form (logic bug 1, row S3)', async () => {
    signInAs('national_coordinator');
    const view = await invite();
    await acceptWith(tokenOf(view), {
      email: 'someone.else@example.org',
      memberType: 'parent',
      chapterId: 'ch-2',
      demId: 'dem-bg-99999',
      childDemId: 'dem-bg-88888',
    });
    const userId = userByEmail('boyan.iliev@example.org');
    expect(userByEmail('someone.else@example.org')).toBe('');
    expect(db.get('members', userId)).toMatchObject({
      memberType: 'active',
      chapterId: 'ch-1',
      demId: 'DEM-BG-30001',
    });
  });

  it('keeps an officer’s invitation to the queue with the typed DeM ID as the claim', async () => {
    signInAs('chapter_secretary');
    const view = await invite({ demId: null });
    await acceptWith(tokenOf(view), { email: 'x@example.org', chapterId: 'ch-2' });
    const userId = userByEmail('boyan.iliev@example.org');
    expect(db.get('members', userId)?.chapterId).toBe('ch-1');
    expect(db.get('signupRequests', userId)).toMatchObject({ claimedDemId: 'DEM-BG-30001' });
  });

  it('cannot be used twice', async () => {
    signInAs('national_coordinator');
    const view = await invite();
    await acceptWith(tokenOf(view));
    const again = await acceptWith(tokenOf(view)).catch((e: unknown) => e);
    expect(again).toMatchObject({ formErrorKey: 'invitations.errors.invalidLink' });
  });
});
