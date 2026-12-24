import type { MemberType, Role, RoleAssignment, SpecialAssignment, SubjectRole } from './access';
import type { ID, ISODate, ISODateTime, LocalizedText, PageQuery, PersonRef } from './common';
import type { NotificationPreferences } from './notifications';
import type { ImportedPosition } from './positions';

/**
 * pending = signed up, awaiting administrator verification; suspended / expelled = every permission
 * revoked immediately (docs/ROLES-AND-PERMISSIONS.md §5).
 */
export const ACCOUNT_STATUSES = ['active', 'suspended', 'pending', 'expelled'] as const;
export type AccountStatus = (typeof ACCOUNT_STATUSES)[number];

/** Documents a member signs at signup; version and timestamp are recorded (docs/BRIEF.md › Login). */
export const CONSENT_KINDS = ['privacy', 'terms', 'photo'] as const;
export type ConsentKind = (typeof CONSENT_KINDS)[number];

export interface ConsentRecord {
  kind: ConsentKind;
  /** Version of the signed document, e.g. "2026-09". */
  version: string;
  acceptedAt: ISODateTime;
  /** The three consents of one box share a batch id (M2d). Absent on older rows. */
  batchId?: string;
  /** The parent who gave the consent for a child under 14; absent when the member gave it. */
  givenByUserId?: ID | null;
  /** `false` for a declined choice (the photo box left unticked); absent means granted. */
  granted?: boolean;
}

/** Login account (credentials are never exposed to the client). */
export interface User {
  id: ID;
  username: string;
  status: AccountStatus;
  lastLoginAt: ISODateTime | null;
  createdAt: ISODateTime;
  /** Future: authenticator-app MFA. Always false in the prototype. */
  mfaEnabled: boolean;
}

export interface PrivacySettings {
  /** Appear in the privacy-safe chapter directory. */
  showInDirectory: boolean;
  /** Allow other members to send in-app messages. */
  allowMessages: boolean;
}

/**
 * Restricted personal data. Visible only to the member themself and to staff authorised by
 * `canViewMemberPrivateFields` (member.profile.read at a scope covering the member's chapter).
 * NEVER included in DirectoryEntry or MemberSummary.
 */
export interface MemberPrivateFields {
  email: string;
  phone: string | null;
  /**
   * When the current phone number was confirmed with a one-time code. Records that never went
   * through a change count as verified at `joinedAt`.
   */
  phoneVerifiedAt: ISODateTime | null;
  /** Mandatory for active members (minimum age 12; senior transition at 21). */
  birthDate: ISODate | null;
  address: string | null;
  consents: ConsentRecord[];
}

/** Public member profile (no restricted fields). */
export interface MemberProfile {
  userId: ID;
  firstName: LocalizedText;
  lastName: LocalizedText;
  /** Usually "First Last" in each script (Latin for EN, Cyrillic for BG). */
  displayName: LocalizedText;
  avatarUrl: string | null;
  /** Governs what the person sees (docs/ROLES-AND-PERMISSIONS.md §2). */
  memberType: MemberType;
  /** DeMolay International member id — active members, seniors and advisors; null for parents. */
  demId: string | null;
  /** Parents: the members they are linked to (their children). Empty for everyone else. */
  linkedMemberIds: ID[];
  /** Home chapter — managed by synchronisation/administration, not editable by the member. */
  chapterId: ID;
  /** Imported organizational position (demo data) — not editable by the member. */
  importedPosition: ImportedPosition | null;
  joinedAt: ISODate;
  /** The day the automatic move to senior at 21 happened (M2d); absent for everyone else. */
  seniorSince?: ISODate | null;
  bio: string | null;
  notificationPreferences: NotificationPreferences;
  privacy: PrivacySettings;
}

/**
 * A phone number waiting for its one-time code. The code itself is never part of the profile; it is
 * returned once by `requestPhoneChange` (demo mode only).
 */
export interface PendingPhoneChange {
  phone: string;
  expiresAt: ISODateTime;
  /** Null when the provider does not count attempts (the screen then hides the counter). */
  attemptsLeft: number | null;
}

/** The languages a member can receive emails and text messages in. */
export const MESSAGE_LANGUAGES = ['bg', 'en'] as const;
export type MessageLanguage = (typeof MESSAGE_LANGUAGES)[number];

/** The signed-in member's own profile, including their own restricted fields. */
export interface CurrentMember extends MemberProfile {
  /** Language of the emails and text messages sent to this member (decision 42). */
  language: MessageLanguage;
  account: User;
  private: MemberPrivateFields;
  /** A requested phone change that is not confirmed yet (the stored number stays unchanged). */
  pendingPhone: PendingPhoneChange | null;
  /** Parents: the linked members by name only (no contact data, no photo). Empty for others. */
  linkedMembers: Array<
    Pick<PersonRef, 'id' | 'displayName'> & {
      /**
       * A child under 14 needs a parent's consent (`needed` until a parent gives it, then `given`);
       * for a child of 14 or more the child consents and the parent sees the status only.
       * Absent reads as `not_needed`. A flag, never a birth date (M2d.8).
       */
      parentConsent?: 'needed' | 'given' | 'not_needed';
      /**
       * Demo backend only (M2i.4): a child under 14 whose accepted versions are older than the
       * current ones. The database has no such field yet; absent means unknown, and the parent's
       * renewal card then offers the button and treats `nothingToRenew` as done.
       */
      consentStale?: boolean;
    }
  >;
}

/**
 * Fields a member may change on their own profile (everything else is read-only for them). The
 * phone number is changed only through `requestPhoneChange` and `confirmPhoneChange`.
 */
export interface OwnProfileUpdate {
  bio?: string | null;
  avatarUrl?: string | null;
  privacy?: Partial<PrivacySettings>;
  /** Language of emails and text messages (separate from the interface language of the browser). */
  language?: MessageLanguage;
}

export interface PhoneChangeRequestInput {
  phone: string;
}

export interface PhoneChangeConfirmInput {
  code: string;
}

/**
 * Result of `requestPhoneChange`. `simulatedCode` is shown on screen in demo mode only (no SMS);
 * `delivery` says whether the code travels by SMS from the provider or is simulated.
 */
export interface PhoneChangeTicket {
  phone: string;
  expiresAt: ISODateTime;
  /** Null when the provider does not count attempts. */
  attemptsLeft: number | null;
  simulatedCode?: string;
  /** `saved`: no code was needed (email code only); the number is stored, unverified. */
  delivery: 'sms' | 'simulated' | 'saved';
}

/**
 * Privacy-safe directory entry for ordinary members. Structurally cannot carry contact data:
 * name, photo, chapter and organizational position.
 */
export interface DirectoryEntry {
  /** User id. */
  id: ID;
  displayName: LocalizedText;
  avatarUrl: string | null;
  chapterId: ID;
  /** Imported position title (demo data), or null. */
  position: LocalizedText | null;
  positionIsDemoData: boolean;
  /** True for officers/advisors — computed server-side so the UI never inspects role names. */
  isLeader: boolean;
}

/** Row in staff member lists (Member Management / Administration / officer roster). No contact data. */
export interface MemberSummary {
  userId: ID;
  displayName: LocalizedText;
  avatarUrl: string | null;
  chapterId: ID;
  status: AccountStatus;
  memberType: MemberType;
  /** Active roles, highest rank first (may be empty). */
  roles: SubjectRole[];
  importedPosition: ImportedPosition | null;
  joinedAt: ISODate;
  lastLoginAt: ISODateTime | null;
}

/** Full staff view of a member. `private` is null unless the viewer may see restricted fields. */
export interface MemberDetail extends MemberProfile {
  /** `username` is the login name: null unless `private` is present (decision: no usernames in rosters). */
  account: Omit<User, 'username'> & { username: string | null };
  /** Active role assignments (ended terms excluded). */
  roleAssignments: RoleAssignment[];
  specialAssignments: SpecialAssignment[];
  /** Parents: the linked members, by name only (never an editable DeM ID). */
  linkedMembers: PersonRef[];
  private: MemberPrivateFields | null;
}

export interface MemberListQuery extends PageQuery {
  search?: string;
  /** Omit for all chapters. */
  chapterId?: ID;
  role?: Role | 'all';
  memberType?: MemberType | 'all';
  status?: AccountStatus | 'all';
}

export interface MemberStatusChangeInput {
  userId: ID;
  /** Never `pending`: that status only arises from signup. */
  status: Exclude<AccountStatus, 'pending'>;
  reason: string;
}
