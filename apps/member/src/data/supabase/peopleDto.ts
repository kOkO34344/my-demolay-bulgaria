import type { z } from 'zod';

import type {
  chapterPeopleItemSchema,
  claimMineSchema,
  enrichmentListItemSchema,
  enrichmentMineSchema,
  minorReviewItemSchema,
  peopleListItemSchema,
  personRestrictedSchema,
  personViewSchema,
  wavePreviewSchema,
  waveSchema,
} from '@db/contracts/people';

import { isMinor } from '@/domain/rules/people';
import type {
  ChapterPerson,
  EnrichmentAnswers,
  EnrichmentView,
  MinorReviewItem,
  MyPersonRecord,
  PersonDetail,
  PersonRestricted,
  PersonSummary,
  RolloutWave,
  WaveNumber,
  WavePreview,
} from '@/domain/types/people';

/**
 * The registry RPCs' answers (`supabase/contracts/people.ts`) as the app's DTOs. Nothing here reads
 * a table: the shapes come from the definer functions, and a value the database does not expose is
 * given the neutral default the screens already handle (named in each mapper).
 */

type ListItem = z.infer<typeof peopleListItemSchema>;
type PersonView = z.infer<typeof personViewSchema>;
type RestrictedDto = z.infer<typeof personRestrictedSchema>;
type ChapterItem = z.infer<typeof chapterPeopleItemSchema>;
type EnrichmentItem = z.infer<typeof enrichmentListItemSchema>;
type EnrichmentMine = z.infer<typeof enrichmentMineSchema>;
type WaveDto = z.infer<typeof waveSchema>;
type PreviewDto = z.infer<typeof wavePreviewSchema>;
type ClaimDto = z.infer<typeof claimMineSchema>;
type MinorItem = z.infer<typeof minorReviewItemSchema>;

const NO_TEXT = { en: '', bg: '' };

export function toPersonSummary(dto: ListItem): PersonSummary {
  return {
    id: dto.id,
    demId: dto.demId,
    displayName: dto.displayName,
    memberType: dto.memberType,
    chapterId: dto.chapterId,
    chapterKind: dto.chapterKind,
    diStatus: dto.diStatus,
    claimState: dto.claimState,
    wave: (dto.wave ?? null) as PersonSummary['wave'],
    hasEmail: dto.hasEmail,
    hasPhone: dto.hasPhone,
    hasBirthDate: dto.hasBirthDate,
    isMinor: dto.isMinor,
    ageBand: dto.ageBand as PersonSummary['ageBand'],
  };
}

/**
 * The core record. `importKey` has no source in the database (the import hash never leaves it), so
 * it is empty; `importedMemberType` is the stored class, `memberType` the effective one.
 */
export function toPersonDetail(dto: PersonView): PersonDetail {
  return {
    id: dto.id,
    demId: dto.demId,
    displayName: dto.displayName,
    memberType: dto.effectiveMemberType,
    chapterId: dto.chapterId,
    chapterKind: dto.chapterKind,
    diStatus: dto.diStatus,
    claimState: dto.claimState,
    wave: (dto.wave ?? null) as PersonDetail['wave'],
    hasEmail: dto.email !== null,
    hasPhone: dto.phone !== null,
    hasBirthDate: dto.birthDate !== null,
    isMinor: dto.isMinor,
    ageBand: dto.ageBand as PersonDetail['ageBand'],
    importKey: '',
    firstName: dto.firstName,
    middleName: { en: dto.middleName.en ?? '', bg: dto.middleName.bg ?? '' },
    lastName: dto.lastName,
    importedMemberType: dto.memberType,
    advisorStatus: dto.advisorStatus,
    chapterCode: dto.chapterCode,
    majorityOn: dto.majorityOn,
    birthDate: dto.birthDate,
    birthDateSelfDeclared: dto.birthDateSelfDeclared,
    email: dto.email,
    phone: dto.phone,
    addressLine: dto.address.line,
    city: dto.address.city,
    postalCode: dto.address.postalCode,
    country: dto.address.country,
    positions: dto.positions,
    claimedAt: dto.claimedAt,
    claimSentAt: dto.claimSentAt,
    claimSendCount: dto.claimSendCount,
    source: dto.source,
    ledgerMatched: dto.ledgerMatched,
    corrections: dto.corrections,
    confirmFields: dto.confirmFields,
    createdAt: dto.createdAt,
    updatedAt: dto.updatedAt,
  };
}

export function toPersonRestricted(dto: RestrictedDto): PersonRestricted {
  const { id, ledgerImport, extraColumns, ...rest } = dto;
  return {
    ...(rest as unknown as Omit<PersonRestricted, 'personId' | 'ledgerImport' | 'extraColumns'>),
    personId: id,
    // SQL answers `{}` for no ledger row.
    ledgerImport: Object.keys(ledgerImport).length > 0 ? ledgerImport : null,
    extraColumns: extraColumns as Record<string, string>,
  };
}

export function toChapterPerson(dto: ChapterItem): ChapterPerson {
  return { ...dto };
}

/**
 * An answer set as an administrator reads it. `enrichment_list` names the account (`userId`), not
 * the person record, and no RPC links the two, so `personId` stays absent (the drawer then finds
 * no match); matching on a name would be a guess.
 */
export function toEnrichmentView(dto: EnrichmentItem): EnrichmentView {
  return {
    userId: dto.userId,
    // The person record is read from the database by the claimed account, never matched by name.
    ...(dto.personId ? { personId: dto.personId } : {}),
    displayName: dto.displayName,
    chapterId: dto.chapterId,
    interestsText: dto.interestsText,
    studyWorkField: dto.studyWorkField,
    skillsToDevelop: dto.skillsToDevelop,
    preferredEventType: dto.preferredEventType,
    socialMedia: dto.socialMedia,
    completedAt: dto.completedAt,
    skippedAt: dto.skippedAt,
  };
}

/** Null until the member has answered or skipped (the SQL row exists only after one of the two). */
export function toEnrichmentAnswers(dto: EnrichmentMine): EnrichmentAnswers | null {
  if (dto.completedAt === null && dto.skippedAt === null) return null;
  return {
    interestsText: dto.interestsText,
    studyWorkField: dto.studyWorkField,
    skillsToDevelop: dto.skillsToDevelop,
    preferredEventType: dto.preferredEventType,
    socialMedia: dto.socialMedia,
    completedAt: dto.completedAt,
    skippedAt: dto.skippedAt,
  };
}

export function toRolloutWave(dto: WaveDto): RolloutWave {
  return {
    wave: dto.wave as WaveNumber,
    label: dto.label,
    opensOn: dto.opensOn,
    status: dto.status,
    openedAt: dto.openedAt,
    people: dto.peopleCount,
  };
}

/**
 * Counts only. `remindable` has no counter in SQL: the invited people are its upper bound, and the
 * three-reminder and seven-day limits are enforced when a reminder is sent (`reminderLimit`,
 * `reminderTooSoon`), so a click never over-sends.
 */
export function toWavePreview(dto: PreviewDto): WavePreview {
  return {
    wave: dto.wave as WaveNumber,
    inWave: dto.inWave,
    eligible: dto.eligible,
    withoutEmail: dto.withoutEmail,
    alreadyInvited: dto.alreadyInvited,
    alreadyClaimed: dto.alreadyClaimed,
    minorsAmongEligible: dto.minorsAmongEligible,
    remindable: dto.alreadyInvited,
    perChapter: dto.perChapter.map((row) => ({ chapterId: row.chapterId, eligible: row.eligible })),
  };
}

/**
 * The member's own record. `birthDateSelfDeclared` and the middle name are not in the answer (false
 * and empty); `isMinor` is read from the member's own birth date; the claim state of a record that
 * is being read by its claimant is `claimed`.
 */
export function toMyPersonRecord(dto: ClaimDto): MyPersonRecord | null {
  const person = dto.person;
  if (!person) return null;
  return {
    personId: person.id,
    demId: person.demId,
    firstName: person.firstName,
    middleName: NO_TEXT,
    lastName: person.lastName,
    memberType: person.memberType,
    chapterId: person.chapterId,
    chapterKind: person.chapterKind,
    email: person.email,
    phone: person.phone,
    addressLine: person.address.line,
    city: person.address.city,
    postalCode: person.address.postalCode,
    country: person.address.country,
    birthDate: person.birthDate,
    birthDateSelfDeclared: false,
    isMinor: isMinor(person.birthDate, new Date()),
    claimState: 'claimed',
    missingFields: dto.missingFields,
    confirmFields: dto.confirmFields,
    step: dto.step,
    corrections: person.corrections,
  };
}

/** `submittedAt` is not in the answer: the list is already in submission order, a constant keeps it. */
const SUBMITTED_UNKNOWN = '1970-01-01T00:00:00.000Z';

export function toMinorReviewItem(dto: MinorItem): MinorReviewItem {
  return {
    childId: dto.childId,
    childName: dto.child.displayName,
    childChapterId: dto.child.chapterId,
    childAge: dto.child.age,
    parentId: dto.parentId,
    parentName: dto.parent?.displayName ?? null,
    parentChapterId: dto.parent?.chapterId ?? null,
    parentAccountExists: dto.parentAccountExists,
    parentConsentGiven: dto.parentConsentExists,
    parentEmailDomain: dto.parentEmailDomain === '' ? null : dto.parentEmailDomain,
    status: dto.status,
    submittedAt: SUBMITTED_UNKNOWN,
  };
}
