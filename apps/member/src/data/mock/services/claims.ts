import { appendAudit, db, type MemberRecord, type PersonRecordRow } from '@/data/store';
import { CLAIM_TTL_DAYS, type Invitation, type ISODate } from '@/domain';
import { clock } from '@/lib/clock';
import { createId } from '@/lib/ids';
import { paths } from '@/lib/routes';

import { newLinkToken } from './invitations';
import { auditText } from './people';
import { queueMail } from './outbox';

/**
 * The claim at sign-up and the parent of a minor (M2d). A claim binds a pending person record to
 * the new account (`internal.person_claim_apply`); a minor's claim also invites the parent by an
 * invitation of kind `minor_claim`, once per parent email.
 */

export function domainOf(email: string): string | null {
  const domain = email.split('@')[1];
  return domain ? domain.toLowerCase() : null;
}

/** The address as one line for the account (`members.private.address`). */
export function joinAddress(person: Pick<PersonRecordRow, 'addressLine' | 'city'>): string | null {
  const text = [person.addressLine, person.city].filter(Boolean).join(', ');
  return text === '' ? null : text;
}

/** A pending `minor_claim` invitation for this parent email, if one is open. */
export function pendingParentInvitation(parentEmail: string): Invitation | undefined {
  return db.find(
    'invitations',
    (i) =>
      i.kind === 'minor_claim' &&
      i.status === 'pending' &&
      i.email.toLowerCase() === parentEmail.toLowerCase() &&
      Date.parse(i.expiresAt) > clock.now().getTime(),
  )[0];
}

/** An account (parent or other) that already uses this email address. */
function accountWithEmail(email: string): MemberRecord | undefined {
  return db.find('members', (m) => m.private.email.toLowerCase() === email.toLowerCase())[0];
}

/**
 * Invites the parent of a minor: one pending invitation per parent email (a second child with the
 * same parent email gets none: an administrator links the sibling), none when the parent already
 * has an account. Writes `parent.invited` (counts only) and queues the parent's email.
 */
export function inviteParent(
  child: MemberRecord,
  parentEmail: string,
  childDemId: string | null,
): void {
  const email = parentEmail.trim().toLowerCase();
  if (pendingParentInvitation(email) || accountWithEmail(email)) return;
  const now = clock.now();
  const invitation: Invitation = {
    id: createId('inv'),
    token: newLinkToken(),
    kind: 'minor_claim',
    personId: null,
    childUserId: child.userId,
    email,
    firstName: '',
    lastName: '',
    memberType: 'parent',
    chapterId: child.chapterId,
    demId: null,
    childDemId,
    invitedBy: child.userId,
    preApproved: false,
    createdAt: now.toISOString(),
    expiresAt: new Date(now.getTime() + CLAIM_TTL_DAYS * 86_400_000).toISOString(),
    status: 'pending',
    acceptedAt: null,
    acceptedUserId: null,
    revokedAt: null,
  };
  db.upsert('invitations', invitation);
  appendAudit(null, {
    action: 'parent.invited',
    actorId: child.userId,
    scope: 'self',
    entityType: 'invitation',
    entityId: invitation.id,
    chapterId: child.chapterId,
    summary: auditText('Invited a parent', 'Поканен родител'),
    metadata: { count: 1 },
  });
  // The parent has no language yet: the email is bilingual. The mock keeps the link so a demo can open it.
  queueMail({
    userId: null,
    recipientDomain: domainOf(email),
    key: 'parentInvite',
    language: 'both',
    params: { firstName: child.firstName.en, link: paths.invite(invitation.token) },
  });
}

export interface ClaimApplyInput {
  person: PersonRecordRow;
  member: MemberRecord;
  /** A birth date typed by the claimant because the record had none. */
  suppliedBirthDate: ISODate | null;
  parentEmail: string | null;
}

/**
 * `internal.person_claim_apply`: links the person record to the new account, copies the record's
 * address into the account, flags a self-declared birth date and, for a minor, invites the parent.
 * Writes `person.claimed` (and `person.birth_date_supplied`). Call inside a transaction.
 */
export function applyClaim(input: ClaimApplyInput): void {
  const { person, member } = input;
  const now = clock.nowIso();
  db.upsert('personRecords', {
    ...person,
    claimedUserId: member.userId,
    claimedAt: now,
    birthDate: input.suppliedBirthDate ?? person.birthDate,
    birthDateSelfDeclared: input.suppliedBirthDate ? true : person.birthDateSelfDeclared,
    updatedAt: now,
  });
  const address = joinAddress(person);
  db.upsert('members', {
    ...member,
    private: { ...member.private, address: member.private.address ?? address },
  });
  appendAudit(null, {
    action: 'person.claimed',
    actorId: member.userId,
    scope: 'self',
    entityType: 'person',
    entityId: person.id,
    chapterId: person.chapterId,
    summary: auditText('Claimed a person record', 'Заявен запис на човек'),
    metadata: {},
  });
  if (input.suppliedBirthDate) {
    appendAudit(null, {
      action: 'person.birth_date_supplied',
      actorId: member.userId,
      scope: 'self',
      entityType: 'person',
      entityId: person.id,
      chapterId: person.chapterId,
      summary: auditText('Supplied a date of birth', 'Въведена дата на раждане'),
      metadata: {},
    });
  }
  if (input.parentEmail) inviteParent(member, input.parentEmail, person.demId);
}
