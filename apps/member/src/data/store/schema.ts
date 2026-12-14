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
  SyncException,
  SyncJob,
  SyncResult,
  TicketMessage,
  TicketSummary,
  User,
} from '@/domain';

/**
 * Bump whenever the seed data or record shapes change: stale sessionStorage snapshots with a
 * different version are discarded and re-seeded on next load.
 */
export const SCHEMA_VERSION = 9;

/** Server-side member record (public profile + restricted fields). Never returned to the UI as-is. */
export interface MemberRecord extends MemberProfile {
  /** = userId (every stored entity is keyed by `id`). */
  id: ID;
  private: Omit<MemberPrivateFields, 'phoneVerifiedAt'>;
  /** When the phone was last confirmed with a code; absent means verified at `joinedAt`. */
  phoneVerifiedAt?: ISODateTime;
  /** A requested but unconfirmed phone change. The stored number does not change until confirmed. */
  pendingPhone?: PendingPhoneRecord;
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

export interface SyncResultRecord extends SyncResult {
  /** = jobId */
  id: ID;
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
  syncJobs: Record<ID, SyncJob>;
  syncResults: Record<ID, SyncResultRecord>;
  syncExceptions: Record<ID, SyncException>;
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
  'syncJobs',
  'syncResults',
  'syncExceptions',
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
  /** null when signing up from an invitation (the link confirmed the email address). */
  emailCode: string | null;
  phoneCode: string;
  expiresAt: ISODateTime;
  /** Wrong code pairs so far; the draft is discarded at the limit. */
  failedAttempts: number;
}

export interface IntegrationConfig {
  providerLabel: string;
  nextScheduledAt: ISODateTime | null;
}

/** Singleton values (not collections). */
export interface DatabaseMeta {
  session: SessionRecord | null;
  authThrottle: AuthThrottleState;
  /** Keyed by normalised identifier (username). */
  passwordResets: Record<string, PasswordResetRecord>;
  /** Keyed by signup id. */
  signupDrafts: Record<string, SignupDraftRecord>;
  integration: IntegrationConfig;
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
    syncJobs: {},
    syncResults: {},
    syncExceptions: {},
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
    integration: { providerLabel: 'Demo member registry', nextScheduledAt: null },
    seededAt,
  };
}
