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
  ISODateTime,
  MemberPrivateFields,
  MemberProfile,
  Notification,
  OnboardingRecord,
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

/**
 * Bump whenever the seed data or record shapes change: stale sessionStorage snapshots with a
 * different version are discarded and re-seeded on next load.
 */
export const SCHEMA_VERSION = 11;

/** Server-side member record (public profile + restricted fields). Never returned to the UI as-is. */
export interface MemberRecord extends MemberProfile {
  /** = userId (every stored entity is keyed by `id`). */
  id: ID;
  private: Omit<MemberPrivateFields, 'phoneVerifiedAt'>;
  /** When the phone was last confirmed with a code; absent means verified at `joinedAt`. */
  phoneVerifiedAt?: ISODateTime;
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
  tickets: Record<ID, TicketRecord>;
  ticketMessages: Record<ID, TicketMessage>;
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
  'tickets',
  'ticketMessages',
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

/** Singleton values (not collections). */
export interface DatabaseMeta {
  session: SessionRecord | null;
  authThrottle: AuthThrottleState;
  /** Keyed by normalised identifier (username). */
  passwordResets: Record<string, PasswordResetRecord>;
  /** Keyed by signup id. */
  signupDrafts: Record<string, SignupDraftRecord>;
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
    tickets: {},
    ticketMessages: {},
  };
}

export function defaultMeta(seededAt: ISODateTime): DatabaseMeta {
  return {
    session: null,
    authThrottle: { failedAttempts: 0, lockedUntil: null },
    passwordResets: {},
    signupDrafts: {},
    registrySalt: 'mock-registry-salt',
    seededAt,
  };
}
