import type {
  Announcement,
  AttendanceRecord,
  AuditLogEntry,
  Chapter,
  DemoRoleOverride,
  Event,
  ID,
  InAppMessage,
  Invitation,
  ISODate,
  ISODateTime,
  MemberPrivateFields,
  MemberProfile,
  Notification,
  OnboardingRecord,
  QuestionnaireInput,
  TourKey,
  PositionRoleMapping,
  Resource,
  RoleAssignment,
  RSVP,
  SignupInput,
  SignupRequest,
  SpecialAssignment,
  RegistryMemberType,
  RegistryPlanAction,
  RegistryStatus,
  SyncCounts,
  SyncException,
  SyncJobStatus,
  SyncResult,
  TicketMessage,
  TicketSummary,
  User,
} from '@/domain';
import type {
  ClaimStep,
  EnrichmentAnswers,
  PersonMemberType,
  PersonPosition,
  PersonRestricted,
  PersonSource,
  RolloutWave,
  WaveNumber,
} from '@/domain/types/people';
import type {
  AdjustmentKind,
  Cadence,
  Cents,
  DuesRates,
  DuesSettings,
  Ledger,
  LegacyCurrency,
  LegacyKind,
  PaymentMethod,
  ReceiptState,
} from '@/domain/types/dues';

/**
 * Bump whenever the seed data or record shapes change: stale sessionStorage snapshots with a
 * different version are discarded and re-seeded on next load.
 */
export const SCHEMA_VERSION = 16;

/**
 * One sign-in (the mock's `usage_sessions`, M2g.1): the full IP address (fictional, documentation
 * ranges only in the seed), the approximate city and snapshots taken at sign-in.
 */
export interface UsageSessionRow {
  id: ID;
  userId: ID;
  chapterId: ID | null;
  memberType: 'active' | 'senior' | 'advisor' | 'parent' | null;
  isMinor: boolean;
  startedAt: ISODateTime;
  lastSeenAt: ISODateTime;
  ip: string | null;
  countryCode: string | null;
  region: string | null;
  city: string | null;
  lat: number | null;
  lon: number | null;
  uaFamily: string | null;
  deviceClass: 'phone' | 'tablet' | 'desktop' | 'other' | null;
}

/** One feature event (the mock's `usage_events`): a route id code, never a URL or free text. */
export interface UsageEventRow {
  id: ID;
  sessionId: ID;
  userId: ID;
  chapterId: ID | null;
  isMinor: boolean;
  occurredAt: ISODateTime;
  kind: 'page' | 'feature';
  featureKey: string;
}

/** The role tours one person has seen (M2g.10); `id` = userId. */
export interface TourSeenRecord {
  id: ID;
  userId: ID;
  keys: TourKey[];
  updatedAt: ISODateTime;
}

/** Server-side member record (public profile + restricted fields). Never returned to the UI as-is. */
export interface MemberRecord extends MemberProfile {
  /** = userId (every stored entity is keyed by `id`). */
  id: ID;
  private: Omit<MemberPrivateFields, 'phoneVerifiedAt'>;
  /** When the phone was last confirmed with a code; absent means verified at `joinedAt`, null means never verified. */
  phoneVerifiedAt?: ISODateTime | null;
  /** A requested but unconfirmed phone change. The stored number does not change until confirmed. */
  pendingPhone?: PendingPhoneRecord;
  /** Message language of emails and text messages; absent reads as `bg` (decision 42). */
  language?: 'bg' | 'en';
}

export interface PendingPhoneRecord {
  phone: string;
  code: string;
  expiresAt: ISODateTime;
  attemptsLeft: number;
}

/** Demo credential record. Plain text ONLY because this is a prototype; production uses Argon2id hashes. */
export interface CredentialRecord {
  /** = user id */
  id: ID;
  username: string;
  password: string;
  passwordUpdatedAt: ISODateTime;
}

export interface ReadReceipt {
  /** `${postId}:${userId}` */
  id: string;
  postId: ID;
  userId: ID;
  readAt: ISODateTime;
}

/** The stored result of an import (position and role changes; filled when applied or failed). */
export interface SyncResultRecord extends SyncResult {
  /** = jobId */
  id: ID;
}

/** An import as stored (the file itself is never kept: only its hash and the staged plan rows). */
export interface RegistryImportRecord {
  id: ID;
  filename: string;
  sha256: string;
  status: SyncJobStatus;
  rowCount: number;
  uploadedBy: ID | null;
  uploadedAt: ISODateTime;
  appliedAt: ISODateTime | null;
  counts: SyncCounts;
  /** Hash of the plan at the last validation. */
  planHash: string | null;
  /** Staged rows are purged after this time (30 days after applying; not modelled). */
  purgeAt: ISODateTime | null;
}

/**
 * A staged row. NO names and NO birth dates: they are reduced to `identityKey` when the rows are
 * staged. The DeM ID appears only here and in `registryPeople`.
 */
export interface RegistryImportRowRecord {
  /** `${importId}:${rowNo}` */
  id: ID;
  importId: ID;
  rowNo: number;
  externalRef: string;
  demId: string;
  chapterCode: string;
  positionCode: string | null;
  positionTitleEn: string | null;
  positionTitleBg: string | null;
  memberType: RegistryMemberType;
  registryStatus: RegistryStatus;
  isAdult: boolean;
  parentalConsentDate: string | null;
  identityKey: string;
  planAction: RegistryPlanAction | null;
  matchedUserId: ID | null;
}

/** The registry's view of a person (what the last applied import said). */
export interface RegistryPersonRecord {
  /** = demId */
  id: ID;
  demId: string;
  externalRef: string;
  chapterCode: string;
  positionCode: string | null;
  positionTitleEn: string | null;
  positionTitleBg: string | null;
  memberType: RegistryMemberType;
  registryStatus: RegistryStatus;
  identityKey: string;
  updatedAt: ISODateTime;
}

/** Registry chapter code → chapter (a code that is not here makes a row "unknown chapter"). */
export interface RegistryChapterCodeRecord {
  /** = code */
  id: string;
  code: string;
  chapterId: ID;
  createdAt: ISODateTime;
}

/**
 * A pre-loaded person (the registry of M2d). Organisation-owned fields; for a claimed person the
 * account owns the contact fields and the repositories read them from the member row instead.
 */
export interface PersonRecordRow {
  id: ID;
  /** Issued only by DeMolay International; null until then. */
  demId: string | null;
  /** The import's upsert key: the DeM ID, or `ledger-row-<n>`. Never changes. */
  importKey: string;
  firstNameEn: string;
  middleNameEn: string | null;
  lastNameEn: string;
  firstNameBg: string | null;
  middleNameBg: string | null;
  lastNameBg: string | null;
  /** The class as imported. */
  memberType: PersonMemberType;
  diStatus: string | null;
  advisorStatus: string | null;
  chapterId: ID;
  chapterCode: string | null;
  majorityOn: string | null;
  birthDate: string | null;
  birthDateSelfDeclared: boolean;
  email: string | null;
  phone: string | null;
  addressLine: string | null;
  city: string | null;
  postalCode: string | null;
  country: string | null;
  positions: PersonPosition[];
  rolloutWave: WaveNumber | null;
  waveAssignedBy: ID | null;
  /** No reference to `members`: a rejected claim erases the account and the record survives. */
  claimedUserId: ID | null;
  claimedAt: ISODateTime | null;
  claimSentAt: ISODateTime | null;
  claimSendCount: number;
  source: PersonSource;
  ledgerMatched: boolean;
  /** A claimant's correction note (never applied). */
  corrections: string | null;
  claimStep: ClaimStep;
  /** No chapter on file: the person waits in the hidden holding chapter and picks one at first sign-in. */
  needsChapter?: boolean;
  /** The birth date differs between eScribe and the ledger: confirmed at first sign-in. */
  needsBirthDateConfirm?: boolean;
  isFictional: boolean;
  createdAt: ISODateTime;
  updatedAt: ISODateTime;
}

// ---------------------------------------------------------------------------------------------
// Dues (M2f). One record holds the whole ledger: the engine in `data/mock/services/dues.ts` is a set of pure functions over
// it, the way the SQL band is a set of functions over its tables.
// ---------------------------------------------------------------------------------------------

/** A registry person of the dues ledger (the mock's `person_records`). A subject is a person or a self-signup member. */
export interface DuesPersonRow {
  id: ID;
  demId: string | null;
  chapterId: ID;
  nameEn: string;
  nameBg: string;
  memberType: 'active' | 'senior' | 'advisor' | 'parent';
  status: 'pending' | 'active' | 'suspended' | 'expelled';
  birthDate: ISODate | null;
  /** The account that claimed the person, if any. */
  claimedUserId: ID | null;
}
export interface DuesPlanRow {
  id: ID;
  subjectId: ID;
  cadence: Cadence;
  effectiveFrom: ISODate;
  chosenBy: ID | null;
}
export interface DuesChargeRow {
  id: ID;
  subjectId: ID;
  cadence: Cadence;
  periodStart: ISODate;
  periodEnd: ISODate;
  dueDate: ISODate;
  monthsCharged: number;
  amountCents: Cents;
  state: 'open' | 'void';
  voidReason: string | null;
}
export interface DuesPaymentRow {
  id: ID;
  subjectId: ID;
  ledger: Ledger;
  method: PaymentMethod;
  amountCents: Cents;
  receivedOn: ISODate;
  reference: string | null;
  note: string | null;
  state: 'valid' | 'void';
  voidReason: string | null;
  recordedBy: ID | null;
  createdAt: ISODateTime;
}
export interface DuesAdjustmentRow {
  id: ID;
  subjectId: ID;
  ledger: Ledger;
  kind: AdjustmentKind;
  deltaCents: Cents;
  reasonCode: string;
  note: string | null;
  createdBy: ID;
  createdAt: ISODateTime;
}
export interface DuesLegacyRow {
  id: ID;
  subjectId: ID;
  year: number | null;
  kind: LegacyKind;
  amountCents: Cents;
  originalMinor: number;
  originalCurrency: LegacyCurrency;
  note: string | null;
}
export interface DuesReceiptRow {
  id: ID;
  paymentId: ID;
  number: string;
  issuedAt: ISODateTime;
  purpose: 'dues' | 'old_debts';
  periodFrom: ISODate | null;
  periodTo: ISODate | null;
  state: ReceiptState;
  cancelledAt: ISODateTime | null;
}
export interface DuesSessionRow {
  id: ID;
  subjectId: ID;
  ledger: Ledger;
  amountCents: Cents;
  reference: string;
  aheadMonths: number;
  state: 'pending' | 'paid' | 'expired' | 'rejected';
  createdBy: ID;
}
export interface DuesState {
  settings: DuesSettings;
  rates: DuesRates[];
  people: DuesPersonRow[];
  plans: DuesPlanRow[];
  charges: DuesChargeRow[];
  payments: DuesPaymentRow[];
  adjustments: DuesAdjustmentRow[];
  legacy: DuesLegacyRow[];
  receipts: DuesReceiptRow[];
  /** Last receipt number per year. */
  receiptCounters: Record<string, number>;
  /** `<chargeId>:<stage>` of the reminders sent. */
  reminders: string[];
  sessions: DuesSessionRow[];
  /** The dates the daily run has run for. */
  runs: ISODate[];
}
/** The one record of the `duesLedger` collection (`id` = 'ledger'). */
export interface DuesLedgerRow {
  id: ID;
  state: DuesState;
}

/** The restricted record, 1:1 with a person (`id` = the person id). Read only through audited calls. */
export interface PersonRestrictedRow extends PersonRestricted {
  id: ID;
}

/** The three rollout waves (reference rows); `people` is derived, so it is not stored. */
export interface RolloutWaveRow extends Omit<RolloutWave, 'people'> {
  /** = String(wave) */
  id: ID;
}

/** A member's enrichment answers (`id` = user id). */
export interface EnrichmentRecord extends EnrichmentAnswers {
  id: ID;
  userId: ID;
  updatedAt: ISODateTime;
}

/** An email the mock "queued" (nothing is sent). Holds the key and the first name only. */
export interface MailOutboxRecord {
  id: ID;
  /** The member the mail is for, when the recipient has an account. */
  userId: ID | null;
  /** Domain only for a recipient without an account (a parent invited before sign-up). */
  recipientDomain: string | null;
  /** Template key, e.g. `seniorCongrats` or `parentInvite`. */
  key: string;
  mode: 'immediate';
  /** The recipient's language, or `both` when none is known. */
  language: 'bg' | 'en' | 'both';
  params: Record<string, string>;
  createdAt: ISODateTime;
}

/** A helpdesk ticket as stored: the requester is an id, the summary fields are derived. */
export type TicketRecord = Omit<TicketSummary, 'requester' | 'messageCount' | 'lastSide'> & {
  requesterId: ID;
};

/** Every collection: records keyed by id. */
export interface DatabaseCollections {
  users: Record<ID, User>;
  credentials: Record<ID, CredentialRecord>;
  members: Record<ID, MemberRecord>;
  chapters: Record<ID, Chapter>;
  roleAssignments: Record<ID, RoleAssignment>;
  specialAssignments: Record<ID, SpecialAssignment>;
  positionMappings: Record<ID, PositionRoleMapping>;
  announcements: Record<ID, Announcement>;
  announcementReads: Record<string, ReadReceipt>;
  events: Record<ID, Event>;
  rsvps: Record<ID, RSVP>;
  attendance: Record<ID, AttendanceRecord>;
  resources: Record<ID, Resource>;
  notifications: Record<ID, Notification>;
  messages: Record<ID, InAppMessage>;
  auditLog: Record<ID, AuditLogEntry>;
  registryImports: Record<ID, RegistryImportRecord>;
  registryImportRows: Record<ID, RegistryImportRowRecord>;
  registryPeople: Record<ID, RegistryPersonRecord>;
  registryChapterCodes: Record<string, RegistryChapterCodeRecord>;
  registryExceptions: Record<ID, SyncException>;
  registryImportChanges: Record<ID, SyncResultRecord>;
  signupRequests: Record<ID, SignupRequest>;
  invitations: Record<ID, Invitation>;
  onboarding: Record<ID, OnboardingRecord>;
  questionnaireResponses: Record<ID, QuestionnaireResponseRecord>;
  questionnaireReviews: Record<ID, QuestionnaireReviewRecord>;
  /** Role tours seen, one record per person (M2g.10). */
  toursSeen: Record<ID, TourSeenRecord>;
  /** Usage analytics raw rows (M2g.1/M2g.4); the mock computes the roll-up on read. */
  usageSessions: Record<ID, UsageSessionRow>;
  usageEvents: Record<ID, UsageEventRow>;
  tickets: Record<ID, TicketRecord>;
  ticketMessages: Record<ID, TicketMessage>;
  personRecords: Record<ID, PersonRecordRow>;
  personRestricted: Record<ID, PersonRestrictedRow>;
  rolloutWaves: Record<ID, RolloutWaveRow>;
  memberEnrichment: Record<ID, EnrichmentRecord>;
  mailOutbox: Record<ID, MailOutboxRecord>;
  duesLedger: Record<ID, DuesLedgerRow>;
}

export type CollectionName = keyof DatabaseCollections;
export type EntityOf<K extends CollectionName> = DatabaseCollections[K][string];

export const COLLECTION_NAMES: CollectionName[] = [
  'users',
  'credentials',
  'members',
  'chapters',
  'roleAssignments',
  'specialAssignments',
  'positionMappings',
  'announcements',
  'announcementReads',
  'events',
  'rsvps',
  'attendance',
  'resources',
  'notifications',
  'messages',
  'auditLog',
  'registryImports',
  'registryImportRows',
  'registryPeople',
  'registryChapterCodes',
  'registryExceptions',
  'registryImportChanges',
  'signupRequests',
  'invitations',
  'onboarding',
  'toursSeen',
  'usageSessions',
  'usageEvents',
  'questionnaireResponses',
  'questionnaireReviews',
  'tickets',
  'ticketMessages',
  'personRecords',
  'personRestricted',
  'rolloutWaves',
  'memberEnrichment',
  'mailOutbox',
  'duesLedger',
];

export interface SessionRecord {
  userId: ID;
  issuedAt: ISODateTime;
  demoOverride: DemoRoleOverride | null;
}

export interface AuthThrottleState {
  failedAttempts: number;
  lockedUntil: ISODateTime | null;
}

export interface PasswordResetRecord {
  userId: ID | null;
  code: string;
  expiresAt: ISODateTime;
}

/** Signup details waiting for the email and phone codes (no account exists yet). */
export interface SignupDraftRecord {
  input: SignupInput;
  /** Always set: the email code is required also for invitations (row S1). */
  emailCode: string | null;
  phoneCode: string;
  expiresAt: ISODateTime;
  /** Wrong code pairs so far; the draft is discarded at the limit. */
  failedAttempts: number;
  /** When the codes were last sent (the resend cooldown, row S7); absent reads as "at creation". */
  lastSentAt?: ISODateTime;
  /** Resends so far (at most three, row S7). */
  resendCount?: number;
}

/** One person's answers about one chapter (id = `<userId>:<chapterId>`). */
export interface QuestionnaireResponseRecord {
  id: ID;
  userId: ID;
  chapterId: ID;
  input: QuestionnaireInput;
  updatedAt: ISODateTime;
}

/** The administrator's "reviewed" mark (id = chapterId). */
export interface QuestionnaireReviewRecord {
  id: ID;
  reviewedAt: ISODateTime;
  reviewedBy: ID;
}

/** Singleton values (not collections). */
export interface DatabaseMeta {
  session: SessionRecord | null;
  authThrottle: AuthThrottleState;
  /** Keyed by normalised identifier (username). */
  passwordResets: Record<string, PasswordResetRecord>;
  /** Keyed by signup id. */
  signupDrafts: Record<string, SignupDraftRecord>;
  /** The beta chapter questionnaire switch (the database setting `chapter_questionnaire`); off by default. */
  chapterQuestionnaireOn: boolean;
  /** Salt of the mock identity key (see `identityKey`); never written to the audit log. */
  registrySalt: string;
  /** ISO time the data was seeded (seeds may compute relative dates from it). */
  seededAt: ISODateTime;
}

export interface DatabaseState {
  collections: DatabaseCollections;
  meta: DatabaseMeta;
}

export function emptyCollections(): DatabaseCollections {
  return {
    users: {},
    credentials: {},
    members: {},
    chapters: {},
    roleAssignments: {},
    specialAssignments: {},
    positionMappings: {},
    announcements: {},
    announcementReads: {},
    events: {},
    rsvps: {},
    attendance: {},
    resources: {},
    notifications: {},
    messages: {},
    auditLog: {},
    registryImports: {},
    registryImportRows: {},
    registryPeople: {},
    registryChapterCodes: {},
    registryExceptions: {},
    registryImportChanges: {},
    signupRequests: {},
    invitations: {},
    onboarding: {},
    toursSeen: {},
    usageSessions: {},
    usageEvents: {},
    questionnaireResponses: {},
    questionnaireReviews: {},
    tickets: {},
    ticketMessages: {},
    personRecords: {},
    personRestricted: {},
    rolloutWaves: {},
    memberEnrichment: {},
    mailOutbox: {},
    duesLedger: {},
  };
}

export function defaultMeta(seededAt: ISODateTime): DatabaseMeta {
  return {
    session: null,
    authThrottle: { failedAttempts: 0, lockedUntil: null },
    passwordResets: {},
    signupDrafts: {},
    chapterQuestionnaireOn: false,
    registrySalt: 'mock-registry-salt',
    seededAt,
  };
}
