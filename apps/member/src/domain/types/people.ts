import type { ID, ISODate, ISODateTime, LocalizedText, PageQuery } from './common';
import type { ChapterKind } from './chapters';
import type { AgeBand } from './onboarding';

/**
 * The registry of people (M2d). A person record is an organisation-owned row that exists before
 * the person has an account; the claim links one record to one account. These are the DTOs of the
 * four repositories (`people`, `waves`, `claims`, `minors`); the names and shapes follow
 * `supabase/contracts/people.ts` (M2d.1). Pure types: no React.
 *
 * Privacy split (decision 2): a list row and the core record never carry a restricted value
 * (special-category and family data, enrichment answers); those come from `PersonRestricted` and
 * `EnrichmentView`, which need `person.restricted.read` and are audited on every read.
 */

/** Derived from the record, the invitation and the account; never stored (A4). */
export const CLAIM_STATES = ['unclaimed', 'invited', 'claimed', 'minor_waiting', 'lost'] as const;
export type ClaimState = (typeof CLAIM_STATES)[number];

/** The classes DeMolay International gives a person; parents are never pre-loaded. */
export const PERSON_MEMBER_TYPES = ['active', 'senior', 'advisor'] as const;
export type PersonMemberType = (typeof PERSON_MEMBER_TYPES)[number];

export const WAVE_NUMBERS = [1, 2, 3] as const;
export type WaveNumber = (typeof WAVE_NUMBERS)[number];

export const WAVE_STATUSES = ['planned', 'open', 'closed'] as const;
export type WaveStatus = (typeof WAVE_STATUSES)[number];

export const PARENT_STATUSES = ['mason', 'senior_demolay', 'both', 'neither', 'unknown'] as const;
export type ParentStatus = (typeof PARENT_STATUSES)[number];

export const MINOR_REVIEW_STATUSES = [
  'waiting_parent',
  'waiting_consent',
  'ready',
  'approved',
  'rejected',
] as const;
export type MinorReviewStatus = (typeof MINOR_REVIEW_STATUSES)[number];

/** Where a person record came from. */
export const PERSON_SOURCES = ['di_csv', 'ledger', 'manual'] as const;
export type PersonSource = (typeof PERSON_SOURCES)[number];

/** The steps of the first sign-in wizard; `chapter` is reserved for M2e.5. */
export const CLAIM_STEPS = [
  'confirm',
  'photo',
  'enrichment',
  'chapter',
  'questionnaire',
  'done',
] as const;
export type ClaimStep = (typeof CLAIM_STEPS)[number];

/**
 * Questions asked at the first sign-in because of how the person was imported: a chapter (none on
 * file) and a birth date (eScribe and the dues ledger differ).
 */
export const CONFIRM_FIELDS = ['chapter', 'birthDate'] as const;
export type ConfirmField = (typeof CONFIRM_FIELDS)[number];

/** A chapter a person with no chapter may pick. */
export interface ChapterOption {
  id: ID;
  name: LocalizedText;
}

/** Fields a claimant may be asked for when the record lacks them. */
export const CLAIM_FIELDS = ['birthDate', 'phone', 'address'] as const;
export type ClaimField = (typeof CLAIM_FIELDS)[number];

export const ENRICHMENT_MIN_LENGTH = 50;
export const ENRICHMENT_MAX_LENGTH = 500;
export const SOCIAL_MEDIA_MAX = 6;
export const SOCIAL_HANDLE_MAX = 120;

/** An imported position (the registry's own, as exported). */
export interface PersonPosition {
  code?: string;
  title: string;
  chapterCode?: string;
  since?: ISODate;
}

export interface SocialAccount {
  network: string;
  handle: string;
}

/** A row of the people list: no contact data, no birth date, no restricted data. */
export interface PersonSummary {
  id: ID;
  /** Null for a person DeMolay International has not issued an ID to yet. */
  demId: string | null;
  displayName: LocalizedText;
  /** The effective type (an active member aged 21 or more reads as senior). */
  memberType: PersonMemberType;
  chapterId: ID;
  chapterKind: ChapterKind;
  diStatus: string | null;
  claimState: ClaimState;
  wave: WaveNumber | null;
  hasEmail: boolean;
  hasPhone: boolean;
  hasBirthDate: boolean;
  isMinor: boolean;
  ageBand: AgeBand | null;
}

/** The core record, contacts and birth date included (`person.read`). Audited on every read. */
export interface PersonDetail extends PersonSummary {
  importKey: string;
  firstName: LocalizedText;
  middleName: LocalizedText;
  lastName: LocalizedText;
  /** The class as imported (the effective one is `memberType`). */
  importedMemberType: PersonMemberType;
  advisorStatus: string | null;
  chapterCode: string | null;
  majorityOn: ISODate | null;
  birthDate: ISODate | null;
  birthDateSelfDeclared: boolean;
  email: string | null;
  phone: string | null;
  addressLine: string | null;
  city: string | null;
  postalCode: string | null;
  country: string | null;
  positions: PersonPosition[];
  claimedAt: ISODateTime | null;
  claimSentAt: ISODateTime | null;
  claimSendCount: number;
  source: PersonSource;
  ledgerMatched: boolean;
  /** A correction the claimant noted at first sign-in (names, chapter or DeM ID); never applied. */
  corrections: string | null;
  /** The first sign-in questions still open for this person (an administrator sees them as a badge). */
  confirmFields: ConfirmField[];
  createdAt: ISODateTime;
  updatedAt: ISODateTime;
}

export interface PersonChild {
  name: string;
  birthYear?: number;
}

export interface PersonDegreeDate {
  degree: string;
  on: string;
}

export interface PersonAward {
  name: string;
  on?: string;
}

/** Special-category and family data (`person.restricted.read`). Audited on every read. */
export interface PersonRestricted {
  personId: ID;
  beliefAnswer: string | null;
  isMason: boolean | null;
  sponsorNames: string[];
  sponsorLodge: string | null;
  sponsorLodgeTown: string | null;
  parent1Name: string | null;
  parent1Status: ParentStatus | null;
  parent2Name: string | null;
  parent2Status: ParentStatus | null;
  employerName: string | null;
  jobTitle: string | null;
  employerCity: string | null;
  spouseName: string | null;
  spouseJob: string | null;
  children: PersonChild[];
  degreeDates: PersonDegreeDate[];
  awards: PersonAward[];
  advisoryCouncilHistory: string[];
  diHistory: string[];
  lccCourses: string[];
  diSessions: string[];
  socialNetworks: SocialAccount[];
  /** The matched ledger row as read (`LedgerImportV1`), or null. */
  ledgerImport: Record<string, unknown> | null;
  /** Every CSV column without a mapped field, under its header text. */
  extraColumns: Record<string, string>;
}

export const PERSON_SORTS = ['name', 'chapter', 'wave'] as const;
export type PersonSort = (typeof PERSON_SORTS)[number];

export interface PersonQuery extends PageQuery {
  /** Names (both scripts) and DeM ID. */
  search?: string;
  chapterId?: ID;
  memberType?: PersonMemberType | 'all';
  claimState?: ClaimState | 'all';
  wave?: WaveNumber | 'none' | 'all';
  /** The "No email" view of People. */
  noEmail?: boolean;
  sort?: PersonSort;
}

/** The fields `person_update` edits. Never the restricted data (the import script owns it). */
export interface PersonUpdateInput {
  firstNameEn?: string;
  middleNameEn?: string | null;
  lastNameEn?: string;
  firstNameBg?: string | null;
  middleNameBg?: string | null;
  lastNameBg?: string | null;
  chapterId?: ID;
  memberType?: PersonMemberType;
  diStatus?: string | null;
  advisorStatus?: string | null;
  positions?: PersonPosition[];
  email?: string | null;
  phone?: string | null;
  addressLine?: string | null;
  city?: string | null;
  postalCode?: string | null;
  country?: string | null;
  birthDate?: ISODate | null;
  /** Set only when DeMolay International has issued the ID; a system administrator only. */
  demId?: string | null;
}

/** A wave as listed to the sysadmin. */
export interface RolloutWave {
  wave: WaveNumber;
  label: LocalizedText;
  opensOn: ISODate | null;
  status: WaveStatus;
  openedAt: ISODateTime | null;
  /** People assigned to the wave. */
  people: number;
}

export interface WaveFilter {
  chapterId?: ID;
  /** At most five: the "Send link now" action. */
  personIds?: ID[];
}

export interface WavePreviewChapter {
  chapterId: ID;
  eligible: number;
}

/** Counts only: a preview never names a person. */
export interface WavePreview {
  wave: WaveNumber;
  inWave: number;
  eligible: number;
  withoutEmail: number;
  alreadyInvited: number;
  alreadyClaimed: number;
  minorsAmongEligible: number;
  /** Eligible people who can still be reminded (invited, under three reminders, 7 days apart). */
  remindable: number;
  perChapter: WavePreviewChapter[];
}

/** A simulated link, only in demo mode; the real adapter never returns a token to the browser. */
export interface SimulatedClaimLink {
  personId: ID;
  invitationId: ID;
  /** In-app path of the link. */
  link: string;
}

export interface WaveSendResult {
  wave: WaveNumber;
  /** Links created (opening) or renewed (reminder). */
  sent: number;
  skipped: number;
  delivery: 'simulated' | 'email';
  /** Demo mode only. */
  links?: SimulatedClaimLink[];
}

/** What the claim link shows before sign-up (the preview of the invitation, narrowed). */
export interface ClaimPreview {
  firstName: string;
  chapterName: LocalizedText | null;
  memberType: PersonMemberType;
  needsBirthDate: boolean;
  isMinor: boolean;
  underParentConsentAge: boolean;
  requiresParentEmail: boolean;
}

/** The signed-in member's own person record (never restricted data). */
export interface MyPersonRecord {
  personId: ID;
  demId: string | null;
  firstName: LocalizedText;
  middleName: LocalizedText;
  lastName: LocalizedText;
  memberType: PersonMemberType;
  chapterId: ID;
  chapterKind: ChapterKind;
  email: string | null;
  phone: string | null;
  addressLine: string | null;
  city: string | null;
  postalCode: string | null;
  country: string | null;
  birthDate: ISODate | null;
  birthDateSelfDeclared: boolean;
  isMinor: boolean;
  claimState: ClaimState;
  missingFields: ClaimField[];
  /** Questions still to answer at the first sign-in: pick a chapter, confirm the birth date. */
  confirmFields: ConfirmField[];
  step: ClaimStep;
  corrections: string | null;
}

export interface ClaimConfirmInput {
  /** A name, chapter or DeM ID correction: stored as a note for the administrators, never applied. */
  corrections?: string | null;
  phone?: string | null;
  addressLine?: string | null;
  city?: string | null;
  postalCode?: string | null;
  country?: string | null;
  /** Only when none is on file. */
  birthDate?: ISODate | null;
  /** Required when the birth date supplied makes the member a minor. */
  parentEmail?: string | null;
}

/** Free-text answers (50 to 500 characters each, no suggestion list) and social accounts. */
export interface EnrichmentAnswers {
  interestsText: string | null;
  studyWorkField: string | null;
  skillsToDevelop: string | null;
  preferredEventType: string | null;
  socialMedia: SocialAccount[];
  completedAt: ISODateTime | null;
  skippedAt: ISODateTime | null;
}

export type EnrichmentInput = Pick<
  EnrichmentAnswers,
  'interestsText' | 'studyWorkField' | 'skillsToDevelop' | 'preferredEventType' | 'socialMedia'
>;

/** An answer set as an administrator reads it (`person.restricted.read`). */
export interface EnrichmentView extends EnrichmentAnswers {
  userId: ID;
  /** The person record the answers belong to, when one is linked (M2d.6: the drawer matches on it). */
  personId?: ID;
  displayName: LocalizedText;
  chapterId: ID;
}

/** A pending minor with the pending or active parent account, for the verifier. */
export interface MinorReviewItem {
  childId: ID;
  childName: LocalizedText;
  childChapterId: ID;
  childAge: number | null;
  parentId: ID | null;
  parentName: LocalizedText | null;
  parentChapterId: ID | null;
  parentAccountExists: boolean;
  /** The parent's consent exists (an under-14 only). */
  parentConsentGiven: boolean;
  /** The domain only, never the full address. */
  parentEmailDomain: string | null;
  status: MinorReviewStatus;
  submittedAt: ISODateTime;
}

export const MINOR_DECISIONS = ['approve', 'reject'] as const;
export type MinorDecision = (typeof MINOR_DECISIONS)[number];

export interface MinorDecisionInput {
  childId: ID;
  decision: MinorDecision;
  /** Required when rejecting. */
  reason?: string;
}

/** One person of a chapter as its leaders see them (no birth date, address, email or answers). */
export interface ChapterPerson {
  id: ID;
  demId: string | null;
  displayName: LocalizedText;
  memberType: PersonMemberType;
  claimState: ClaimState;
  /** Only for a person who has not signed up (`unclaimed`, `invited`, `lost`). */
  phone: string | null;
  hasEmail: boolean;
}
