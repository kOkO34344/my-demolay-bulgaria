import { can } from '@/auth/policy';
import { ForbiddenError } from '@/data/errors';
import { db, type MemberRecord, type PersonRecordRow } from '@/data/store';
import type { ChapterKind, ID, ISODate, LocalizedMessage, LocalizedText, Subject } from '@/domain';
import { ageBandOf, ageOn } from '@/domain/rules';
import {
  claimState,
  effectiveMemberType,
  isMinor,
  missingClaimFields,
  type PendingStatus,
} from '@/domain/rules/people';
import type {
  ClaimState,
  ConfirmField,
  MyPersonRecord,
  PersonDetail,
  PersonSummary,
} from '@/domain/types/people';
import { clock } from '@/lib/clock';

import { invitationStatus } from './invitations';

/**
 * Read-side helpers of the people registry (the mock's equivalent of the `internal.person_*`
 * SQL functions). A claimed person's contact data lives on the account (`members.private`); an
 * unclaimed person's lives on the record.
 */

/** The target of a national grant (`person.read`, `person.manage`, ... are national or above). */
export const NATIONAL = { chapterId: null, level: 'national' } as const;

/** Literal bilingual audit text: the summaries of the registry are written by the repositories. */
export function auditText(en: string, bg: string): LocalizedMessage {
  return { kind: 'text', text: { en, bg } };
}

/** `ForbiddenError` unless the subject holds the national permission (the repository re-checks). */
export function assertNational(
  subject: Subject,
  permission: 'person.read' | 'person.restricted.read' | 'person.manage' | 'wave.manage',
): void {
  if (!can(subject, permission, NATIONAL))
    throw new ForbiddenError('permission_denied', permission);
}

export function chapterKindOf(chapterId: ID): ChapterKind {
  return db.get('chapters', chapterId)?.kind ?? 'chapter';
}

/** Name in both scripts: Latin for English, Cyrillic for Bulgarian when known. */
export function personNames(person: PersonRecordRow): {
  first: LocalizedText;
  middle: LocalizedText;
  last: LocalizedText;
  display: LocalizedText;
} {
  const first = { en: person.firstNameEn, bg: person.firstNameBg ?? person.firstNameEn };
  const middle = {
    en: person.middleNameEn ?? '',
    bg: person.middleNameBg ?? person.middleNameEn ?? '',
  };
  const last = { en: person.lastNameEn, bg: person.lastNameBg ?? person.lastNameEn };
  return {
    first,
    middle,
    last,
    display: { en: `${first.en} ${last.en}`, bg: `${first.bg} ${last.bg}` },
  };
}

/** The member row of a claimed person, when the account still exists. */
export function memberOf(person: PersonRecordRow): MemberRecord | undefined {
  return person.claimedUserId ? db.get('members', person.claimedUserId) : undefined;
}

export function personOfUser(userId: ID): PersonRecordRow | undefined {
  return db.find('personRecords', (p) => p.claimedUserId === userId)[0];
}

/** The pending, unexpired claim invitation of a person, if any. */
export function pendingClaimInvitation(personId: ID) {
  return db.find(
    'invitations',
    (i) => i.kind === 'claim' && i.personId === personId && invitationStatus(i) === 'pending',
  )[0];
}

export interface PersonContact {
  email: string | null;
  phone: string | null;
  addressLine: string | null;
  birthDate: ISODate | null;
}

/** Contact data as it is today: the account's for a claimed person, the record's otherwise. */
export function contactOf(person: PersonRecordRow): PersonContact {
  const member = memberOf(person);
  if (member) {
    return {
      email: member.private.email,
      phone: member.private.phone,
      addressLine: member.private.address,
      birthDate: member.private.birthDate,
    };
  }
  return {
    email: person.email,
    phone: person.phone,
    addressLine: person.addressLine,
    birthDate: person.birthDate,
  };
}

export function accountStatusOf(person: PersonRecordRow): PendingStatus | null {
  if (!person.claimedUserId) return null;
  if (!db.get('members', person.claimedUserId)) return null;
  return db.get('users', person.claimedUserId)?.status ?? null;
}

export function claimStateOfPerson(person: PersonRecordRow, now: Date = clock.now()): ClaimState {
  const contact = contactOf(person);
  return claimState({
    claimedUserId: person.claimedUserId,
    accountStatus: accountStatusOf(person),
    hasPendingInvitation: !!pendingClaimInvitation(person.id),
    isMinor: isMinor(contact.birthDate, now),
  });
}

export function summaryOf(person: PersonRecordRow, now: Date = clock.now()): PersonSummary {
  const contact = contactOf(person);
  const member = memberOf(person);
  return {
    id: person.id,
    demId: person.demId,
    displayName: personNames(person).display,
    memberType: member
      ? (member.memberType as PersonSummary['memberType'])
      : effectiveMemberType(person.memberType, contact.birthDate, now, person.majorityOn),
    chapterId: person.chapterId,
    chapterKind: chapterKindOf(person.chapterId),
    diStatus: person.diStatus,
    claimState: claimStateOfPerson(person, now),
    wave: person.rolloutWave,
    hasEmail: !!contact.email,
    hasPhone: !!contact.phone,
    hasBirthDate: !!contact.birthDate,
    isMinor: isMinor(contact.birthDate, now),
    ageBand: ageBandOf(contact.birthDate, now),
  };
}

/** The first sign-in questions still open for a person. */
export function confirmFieldsOf(person: PersonRecordRow): ConfirmField[] {
  return [
    ...(person.needsChapter ? (['chapter'] as const) : []),
    ...(person.needsBirthDateConfirm ? (['birthDate'] as const) : []),
  ];
}

export function detailOf(person: PersonRecordRow, now: Date = clock.now()): PersonDetail {
  const contact = contactOf(person);
  const names = personNames(person);
  return {
    ...summaryOf(person, now),
    importKey: person.importKey,
    firstName: names.first,
    middleName: names.middle,
    lastName: names.last,
    importedMemberType: person.memberType,
    advisorStatus: person.advisorStatus,
    chapterCode: person.chapterCode,
    majorityOn: person.majorityOn,
    birthDate: contact.birthDate,
    birthDateSelfDeclared: person.birthDateSelfDeclared,
    email: contact.email,
    phone: contact.phone,
    addressLine: contact.addressLine,
    city: person.city,
    postalCode: person.postalCode,
    country: person.country,
    positions: person.positions,
    claimedAt: person.claimedAt,
    claimSentAt: person.claimSentAt,
    claimSendCount: person.claimSendCount,
    source: person.source,
    ledgerMatched: person.ledgerMatched,
    corrections: person.corrections,
    confirmFields: confirmFieldsOf(person),
    createdAt: person.createdAt,
    updatedAt: person.updatedAt,
  };
}

/** The signed-in member's own record: contacts and birth date, never restricted data. */
export function myRecordOf(person: PersonRecordRow, now: Date = clock.now()): MyPersonRecord {
  const contact = contactOf(person);
  const names = personNames(person);
  const summary = summaryOf(person, now);
  return {
    personId: person.id,
    demId: person.demId,
    firstName: names.first,
    middleName: names.middle,
    lastName: names.last,
    memberType: summary.memberType,
    chapterId: person.chapterId,
    chapterKind: summary.chapterKind,
    email: contact.email,
    phone: contact.phone,
    addressLine: contact.addressLine,
    city: person.city,
    postalCode: person.postalCode,
    country: person.country,
    birthDate: contact.birthDate,
    birthDateSelfDeclared: person.birthDateSelfDeclared,
    isMinor: summary.isMinor,
    claimState: summary.claimState,
    missingFields: missingClaimFields({
      birthDate: contact.birthDate,
      phone: contact.phone,
      addressLine: contact.addressLine,
      city: person.city,
    }),
    confirmFields: confirmFieldsOf(person),
    step: person.claimStep,
    corrections: person.corrections,
  };
}

/** Age in completed years (Sofia date), or null. */
export function ageOfPerson(person: PersonRecordRow, now: Date = clock.now()): number | null {
  return ageOn(contactOf(person).birthDate, now);
}
