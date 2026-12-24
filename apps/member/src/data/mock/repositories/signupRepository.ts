import { z } from 'zod';

import { canVerifyAccount, invitationIsPreApproved } from '@/auth/policy';
import { signupSchema, signupVerifySchema } from '@/auth/schemas';
import { ConflictError, NotFoundError, ValidationError } from '@/data/errors';
import type { SignupRepository } from '@/data/repositories';
import {
  appendAudit,
  db,
  mockCall,
  subjectForUserRecord,
  type MemberRecord,
  type PersonRecordRow,
  type SignupDraftRecord,
} from '@/data/store';
import {
  CONSENT_KINDS,
  type ConsentKind,
  type ConsentRecord,
  type ID,
  type Invitation,
  type ISODate,
  type LocalizedText,
  type SignupInput,
  type SignupRequest,
  type SignupResult,
  type SignupTicket,
  type User,
} from '@/domain';
import { isSeniorAge } from '@/domain/rules/members';
import { effectiveMemberType, isMinor, needsParentConsent } from '@/domain/rules/people';
import { toSofiaDateKey } from '@/i18n/format';
import { clock } from '@/lib/clock';
import { createId } from '@/lib/ids';
import { phoneVerificationOn } from '@/lib/phoneVerification';
import { paths } from '@/lib/routes';

import { msg, oneTimeCode, validateInput } from '../helpers';
import { defaultNotificationPreferences } from '../seed/demoAccounts';
import { activateAccount } from '../services/accounts';
import { currentConsentVersions } from '../services/consents';
import { applyClaim } from '../services/claims';
import { liveInvitation } from '../services/invitations';
import { notifyUsers } from '../services/notify';
import { claimStateOfPerson } from '../services/people';

/**
 * Open signup — emulated FastAPI endpoints (public, no session).
 *  1. start: details are validated with the same schema as the form; one code is "emailed" and
 *     one "texted" (returned for on-screen display — nothing is sent).
 *  2. verify: both codes must match within 30 minutes and 5 attempts. The account is then created
 *     as `pending` with the consents recorded (version + time), and verifiers are notified.
 * From an invitation link both codes are still required (the email code is never skipped); the
 * invitation decides the member type, email and chapter, and when the inviter may approve accounts
 * the new account opens at once.
 * An email that already has an account gets the same answers and no second account, so the flow
 * never reveals who is registered (production would email that owner instead).
 */

export const SIGNUP_CODE_TTL_MINUTES = 30;
export const MAX_SIGNUP_ATTEMPTS = 5;
/** Seconds between two sends of the codes, and the most resends one signup gets (row S7). */
export const SIGNUP_RESEND_COOLDOWN_SECONDS = 60;
export const MAX_SIGNUP_RESENDS = 3;

const sameText = (value: string): LocalizedText => ({ en: value, bg: value });

function ticketFor(signupId: ID, draft: SignupDraftRecord): SignupTicket {
  return {
    signupId,
    email: draft.input.email,
    phone: draft.input.phone,
    delivery: 'simulated',
    simulatedEmailCode: draft.emailCode ?? undefined,
    phoneCode: phoneVerificationOn(),
    ...(phoneVerificationOn() && { simulatedPhoneCode: draft.phoneCode }),
    expiresAt: draft.expiresAt,
  };
}

function freshCodes(): Pick<
  SignupDraftRecord,
  'emailCode' | 'phoneCode' | 'expiresAt' | 'lastSentAt'
> {
  return {
    emailCode: oneTimeCode(),
    phoneCode: oneTimeCode(),
    lastSentAt: clock.nowIso(),
    expiresAt: new Date(clock.now().getTime() + SIGNUP_CODE_TTL_MINUTES * 60_000).toISOString(),
  };
}

/** The live draft, or NotFoundError (expired drafts are discarded on the way). */
function liveDraft(signupId: ID): SignupDraftRecord {
  const drafts = db.getMeta('signupDrafts');
  const draft = drafts[signupId];
  if (draft && Date.parse(draft.expiresAt) > clock.now().getTime()) return draft;
  if (draft) {
    delete drafts[signupId];
    db.setMeta('signupDrafts', drafts);
  }
  throw new NotFoundError('signup', signupId);
}

function saveDraft(signupId: ID, draft: SignupDraftRecord | null): void {
  const drafts = db.getMeta('signupDrafts');
  if (draft) drafts[signupId] = draft;
  else delete drafts[signupId];
  db.setMeta('signupDrafts', drafts);
}

function emailTaken(email: string): boolean {
  return (
    db.count('credentials', (c) => c.username.toLowerCase() === email) > 0 ||
    db.count('members', (m) => m.private.email.toLowerCase() === email) > 0
  );
}

/** Every active account that may verify this member (they receive the "new signup" notice). */
function verifiersFor(member: Pick<MemberRecord, 'userId' | 'chapterId'>): ID[] {
  return db
    .find('users', (u) => u.status === 'active')
    .filter((u) => {
      const subject = subjectForUserRecord(u.id, null, false);
      return canVerifyAccount(subject, member);
    })
    .map((u) => u.id);
}

/** Creates the account from a confirmed draft: pending, or active for a pre-approved invitation. */
function createAccount(
  input: SignupInput,
  invitation: Invitation | undefined,
  claim: ClaimContext = { person: undefined, suppliedBirthDate: null },
): SignupResult['status'] {
  const now = clock.nowIso();
  const userId = createId('u');
  const firstName = input.firstName.trim();
  const lastName = input.lastName.trim();
  const person = claim.person;
  const displayName: LocalizedText = person
    ? {
        en: `${person.firstNameEn} ${person.lastNameEn}`,
        bg: `${person.firstNameBg ?? person.firstNameEn} ${person.lastNameBg ?? person.lastNameEn}`,
      }
    : sameText(`${firstName} ${lastName}`);
  // One box, three rows with one batch id, version and time. Below 14 a parent gives them later
  // (`giveParentConsent`): none is written for the child.
  const batchId = createId('cb');
  const currentVersions = currentConsentVersions();
  const consents: ConsentRecord[] = needsParentConsent(input.birthDate, clock.now())
    ? []
    : CONSENT_KINDS.filter((kind) => input.consents[kind] || kind === 'photo').map(
        (kind): ConsentRecord => ({
          kind,
          version: currentVersions[kind] ?? '',
          acceptedAt: now,
          batchId,
          // A photo box left unticked is recorded as a declined choice, with its version.
          ...(input.consents[kind] ? {} : { granted: false }),
        }),
      );
  // An active claimant or signup aged 21 or more is a senior by rule (R3).
  const memberType =
    input.memberType === 'active' && isSeniorAge(input.birthDate, clock.now())
      ? 'senior'
      : input.memberType;
  const user: User = {
    id: userId,
    username: input.email,
    status: 'pending',
    lastLoginAt: null,
    createdAt: now,
    mfaEnabled: false,
  };
  const member: MemberRecord = {
    id: userId,
    userId,
    firstName: person
      ? { en: person.firstNameEn, bg: person.firstNameBg ?? person.firstNameEn }
      : sameText(firstName),
    lastName: person
      ? { en: person.lastNameEn, bg: person.lastNameBg ?? person.lastNameEn }
      : sameText(lastName),
    displayName,
    avatarUrl: null,
    memberType,
    // Recorded on approval, once checked against the member list.
    demId: null,
    linkedMemberIds: [],
    chapterId: input.chapterId,
    importedPosition: null,
    joinedAt: toSofiaDateKey(now),
    bio: null,
    notificationPreferences: defaultNotificationPreferences(),
    privacy: { showInDirectory: input.memberType !== 'parent', allowMessages: true },
    language: input.language ?? 'bg',
    // Email code only: the number is kept, never confirmed.
    ...(phoneVerificationOn() ? {} : { phoneVerifiedAt: null }),
    private: {
      email: input.email,
      phone: input.phone,
      birthDate: input.birthDate,
      address: null,
      consents,
    },
  };
  const request: SignupRequest = {
    id: userId,
    userId,
    submittedAt: now,
    emailVerifiedAt: now,
    phoneVerifiedAt: phoneVerificationOn() ? now : null,
    claimedDemId: input.memberType === 'parent' ? null : input.demId,
    childDemId: input.memberType === 'parent' ? input.childDemId : null,
    invitedBy: invitation?.invitedBy ?? null,
    ...(input.parentEmail ? { parentEmail: input.parentEmail } : {}),
  };

  db.transaction(() => {
    db.upsert('users', user);
    db.upsert('credentials', {
      id: userId,
      username: input.email,
      password: input.password,
      passwordUpdatedAt: now,
    });
    db.upsert('members', member);
    db.upsert('signupRequests', request);
    appendAudit(null, {
      action: 'account.signup_submitted',
      actorId: userId,
      entityType: 'member',
      entityId: userId,
      chapterId: input.chapterId,
      scope: 'self',
      summary: msg('messages.audit.signupSubmitted', { name: displayName }),
      metadata: { memberType, invitationId: invitation?.id ?? null },
    });
    if (invitation) acceptInvitation(invitation, userId, displayName);
    if (person) {
      applyClaim({
        person,
        member,
        suppliedBirthDate: claim.suppliedBirthDate,
        parentEmail: isMinor(input.birthDate, clock.now()) ? (input.parentEmail ?? null) : null,
      });
    }
  });

  // A claimant who turns out to be a minor is never opened by the invitation: an administrator checks both accounts.
  if (invitation?.preApproved && !isMinor(input.birthDate, clock.now())) {
    const inviter = subjectForUserRecord(invitation.invitedBy, null, false);
    if (inviter && invitationIsPreApproved(inviter, input.chapterId)) {
      try {
        activateAccount({
          member,
          claimedDemId: request.claimedDemId,
          childDemId: request.childDemId,
          approver: inviter,
          approverId: inviter.userId,
          via: 'invitation',
        });
        return 'active';
      } catch (error) {
        // A parent whose child is not found waits for a verifier like any signup.
        if (!(error instanceof ConflictError)) throw error;
      }
    }
  }

  db.transaction(() => {
    const chapter = db.get('chapters', input.chapterId);
    notifyUsers(verifiersFor(member), {
      category: 'approvals',
      title: msg('messages.notifications.signupSubmitted.title', { name: displayName }),
      body: msg('messages.notifications.signupSubmitted.body', {
        chapter: chapter?.name ?? sameText(input.chapterId),
      }),
      link: { to: paths.verification(), entityType: 'member', entityId: userId },
      actorId: null,
    });
  });
  return 'pending_verification';
}

interface ClaimContext {
  person: PersonRecordRow | undefined;
  /** A birth date typed by the claimant because the record had none. */
  suppliedBirthDate: ISODate | null;
}

function acceptInvitation(invitation: Invitation, userId: ID, name: LocalizedText): void {
  db.upsert('invitations', {
    ...invitation,
    status: 'accepted',
    acceptedAt: clock.nowIso(),
    acceptedUserId: userId,
  });
  appendAudit(null, {
    action: 'invitation.accepted',
    actorId: userId,
    entityType: 'invitation',
    entityId: invitation.id,
    chapterId: invitation.chapterId,
    scope: 'self',
    summary: msg('messages.audit.invitationAccepted', { name }),
  });
  notifyUsers([invitation.invitedBy], {
    category: 'approvals',
    title: msg('messages.notifications.invitationAccepted.title', { name }),
    body: msg('messages.notifications.invitationAccepted.body'),
    link: { to: paths.invitations(), entityType: 'invitation', entityId: invitation.id },
    actorId: null,
  });
}

/** A placeholder only to satisfy the form schema for a person DeMolay International has no ID for yet. */
const NO_ID_YET = 'NO-ID-YET';

interface AppliedInvitation {
  input: SignupInput;
  invitation?: Invitation;
  claim: ClaimContext;
}

/**
 * The input as the server sees it. From an invitation, the member type, email and chapter come
 * from the invitation row, and the DeM IDs only from a pre-approved row, never from what was typed
 * (logic bug 1, row S3). An unknown, used, revoked or expired link is refused. A **claim** link
 * takes the names, type, chapter, DeM ID and birth date from the person record (the birth date
 * from the form only when the record has none); a **minor_claim** link is a parent's and takes the
 * child's DeM ID.
 */
function applyInvitation(input: SignupInput): AppliedInvitation {
  const none: ClaimContext = { person: undefined, suppliedBirthDate: null };
  if (!input.invitationToken) return { input, claim: none };
  const invitation = liveInvitation(input.invitationToken);
  if (!invitation) throw new ValidationError({}, 'invitations.errors.invalidLink');
  const base: SignupInput = {
    ...input,
    memberType: invitation.memberType,
    email: invitation.email,
    chapterId: invitation.chapterId,
    demId: invitation.preApproved ? invitation.demId : input.demId,
    childDemId: invitation.preApproved ? invitation.childDemId : input.childDemId,
  };
  if (invitation.kind === 'claim') {
    const person = invitation.personId ? db.get('personRecords', invitation.personId) : undefined;
    const state = person ? claimStateOfPerson(person) : null;
    if (!person || state === 'claimed' || state === 'minor_waiting') {
      throw new ValidationError({}, 'invitations.errors.invalidLink');
    }
    const birthDate = person.birthDate ?? input.birthDate;
    return {
      invitation,
      claim: { person, suppliedBirthDate: person.birthDate ? null : input.birthDate },
      input: {
        ...base,
        memberType: effectiveMemberType(
          person.memberType,
          birthDate,
          clock.now(),
          person.majorityOn,
        ),
        firstName: person.firstNameEn,
        lastName: person.lastNameEn,
        chapterId: person.chapterId,
        demId: person.demId,
        childDemId: null,
        birthDate,
      },
    };
  }
  if (invitation.kind === 'minor_claim') {
    return {
      invitation,
      claim: none,
      input: { ...base, memberType: 'parent', demId: null, childDemId: invitation.childDemId },
    };
  }
  return { invitation, claim: none, input: base };
}

/** The parent's email of a minor's claim: required below 18, a valid address, never the member's own. */
function assertParentEmail(input: SignupInput): void {
  if (!isMinor(input.birthDate, clock.now())) return;
  const parentEmail = (input.parentEmail ?? '').trim().toLowerCase();
  if (parentEmail === '') {
    throw new ValidationError({ parentEmail: 'peopleDb.errors.parentEmailRequired' });
  }
  if (!z.email().safeParse(parentEmail).success) {
    throw new ValidationError({ parentEmail: 'validation.invalidEmail' });
  }
  if (parentEmail === input.email.trim().toLowerCase()) {
    throw new ValidationError({ parentEmail: 'peopleDb.errors.parentEmailSame' });
  }
}

export function createMockSignupRepository(): SignupRepository {
  return {
    options: () =>
      mockCall(() => ({
        chapters: db
          .find('chapters', (c) => c.status === 'active' && (c.kind ?? 'chapter') === 'chapter')
          .map((c) => ({ id: c.id, name: c.name }))
          .sort((a, b) => a.name.en.localeCompare(b.name.en)),
        consentVersions: currentConsentVersions() as Record<ConsentKind, string>,
      })),

    start: (input) =>
      mockCall((): SignupTicket => {
        const { input: effective, invitation } = applyInvitation({
          ...input,
          invitationToken: input.invitationToken || null,
        });
        const claimKind = invitation?.kind === 'claim' || invitation?.kind === 'minor_claim';
        // A person with no DeM ID yet (the ledger's) claims without one: the form schema needs a value.
        const data = validateInput(signupSchema, {
          ...effective,
          demId: claimKind && !effective.demId ? NO_ID_YET : effective.demId,
          childDemId: claimKind && !effective.childDemId ? NO_ID_YET : effective.childDemId,
        });
        if (invitation?.kind === 'claim') assertParentEmail({ ...effective, ...data });
        const chapter = db.get('chapters', data.chapterId);
        if (!chapter || chapter.status !== 'active') {
          throw new ValidationError({ chapterId: 'messages.validation.unknownChapter' });
        }
        const parentEmail = (effective.parentEmail ?? '').trim().toLowerCase();
        const normalized: SignupInput = {
          ...data,
          demId: data.memberType === 'parent' || data.demId === NO_ID_YET ? null : data.demId,
          childDemId:
            data.memberType !== 'parent' || data.childDemId === NO_ID_YET ? null : data.childDemId,
          invitationToken: data.invitationToken || null,
          language: effective.language === 'en' ? 'en' : 'bg',
          parentEmail: parentEmail === '' ? null : parentEmail,
        };
        const signupId = createId('signup');
        const draft: SignupDraftRecord = {
          input: normalized,
          failedAttempts: 0,
          resendCount: 0,
          ...freshCodes(),
        };
        saveDraft(signupId, draft);
        return ticketFor(signupId, draft);
      }),

    resend: (signupId) =>
      mockCall((): SignupTicket => {
        const current = liveDraft(signupId);
        const sentAt = Date.parse(current.lastSentAt ?? '') || 0;
        if (
          (current.resendCount ?? 0) >= MAX_SIGNUP_RESENDS ||
          clock.now().getTime() - sentAt < SIGNUP_RESEND_COOLDOWN_SECONDS * 1000
        ) {
          throw new ConflictError('accounts.errors.rateLimited');
        }
        const draft: SignupDraftRecord = {
          ...current,
          ...freshCodes(),
          failedAttempts: 0,
          resendCount: (current.resendCount ?? 0) + 1,
        };
        saveDraft(signupId, draft);
        return ticketFor(signupId, draft);
      }),

    verify: (input) =>
      mockCall((): SignupResult => {
        const data = validateInput(signupVerifySchema, input);
        const draft = liveDraft(data.signupId);
        const errors: Record<string, string> = {};
        if (draft.emailCode !== null && data.emailCode !== draft.emailCode) {
          errors.emailCode = 'signup.errors.wrongCode';
        }
        if (phoneVerificationOn() && data.phoneCode !== draft.phoneCode) {
          errors.phoneCode = 'signup.errors.wrongCode';
        }
        if (Object.keys(errors).length > 0) {
          const failedAttempts = draft.failedAttempts + 1;
          if (failedAttempts >= MAX_SIGNUP_ATTEMPTS) {
            saveDraft(data.signupId, null);
            throw new ValidationError({}, 'signup.errors.tooManyAttempts');
          }
          saveDraft(data.signupId, { ...draft, failedAttempts });
          throw new ValidationError(errors);
        }

        saveDraft(data.signupId, null);
        if (emailTaken(draft.input.email)) {
          return { status: 'pending_verification', username: draft.input.email };
        }
        // The invitation may have been revoked or used while the codes were open.
        const { input: effective, invitation, claim } = applyInvitation(draft.input);
        const status = createAccount(
          { ...effective, parentEmail: draft.input.parentEmail ?? null },
          invitation,
          claim,
        );
        return { status, username: draft.input.email };
      }),
  };
}
