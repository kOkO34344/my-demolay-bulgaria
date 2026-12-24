import type { MemberType, RoleAssignment, SpecialAssignment, Subject, SubjectRole } from './access';
import type { ID, ISODateTime } from './common';
import type { CurrentMember, User } from './members';

/** Personas offered by the demo role switcher (prototype only). */
export const DEMO_PERSONAS = [
  'active_member',
  'parent',
  'chapter_secretary',
  'chapter_chairman',
  'chapter_treasurer',
  'national_coordinator',
  'sysadmin',
] as const;
export type DemoPersonaId = (typeof DEMO_PERSONAS)[number];

/** Demo role switcher override (prototype only; never present in production). */
export interface DemoRoleOverride {
  persona: DemoPersonaId;
  memberType: MemberType;
  roles: SubjectRole[];
  linkedMemberIds: ID[];
  switchedAt: ISODateTime;
}

export interface DemoState {
  /** VITE_DEMO_MODE !== 'false' */
  enabled: boolean;
  override: DemoRoleOverride | null;
}

/**
 * The authenticated session (in production: GET /api/v1/auth/session backed by an HttpOnly cookie).
 * `subject` is the EFFECTIVE principal used for every policy check (includes any demo override);
 * `assignments` are the user's real role assignments.
 */
export interface Session {
  user: User;
  member: CurrentMember;
  /** The user's real, active role assignments (zero or more). */
  assignments: RoleAssignment[];
  specialAssignments: SpecialAssignment[];
  subject: Subject;
  demo: DemoState;
  issuedAt: ISODateTime;
  /** Prototype sessions end with the browser session (sessionStorage); no fixed expiry. */
  expiresAt: ISODateTime | null;
}

export interface LoginInput {
  /**
   * What the person types in the sign-in field: the username in demo builds (the mock), the email
   * address in supabase builds (GoTrue signs in by email).
   */
  username: string;
  password: string;
  /** Visual only in the prototype — sessions are always session-scoped. */
  remember: boolean;
}

export interface PasswordChangeInput {
  currentPassword: string;
  newPassword: string;
}

export interface PasswordResetRequestInput {
  /**
   * Username in demo builds, the email address in supabase builds. Neither flow reveals whether an
   * account exists.
   */
  identifier: string;
}

/**
 * Recovery ticket. `simulated` (demo builds): the code is shown on screen instead of being emailed.
 * `email` (supabase builds): the code was emailed, so the ticket carries none.
 */
export interface PasswordResetTicket {
  identifier: string;
  delivery: 'simulated' | 'email';
  simulatedCode?: string;
  expiresAt: ISODateTime;
}

export interface PasswordResetInput {
  identifier: string;
  code: string;
  newPassword: string;
}

/**
 * Two-step sign-in (TOTP, authenticator app). `required`: the member holds a high-privilege role or permission;
 * `enforced`: the owner has turned enforcement on in the database; `enrolled`: a verified factor exists;
 * `level`: the assurance level of this session (`aal2` = the code was entered in this session).
 */
export interface MfaState {
  required: boolean;
  enforced: boolean;
  enrolled: boolean;
  level: 'aal1' | 'aal2';
}

/** A factor that waits for its first code: the QR image (an SVG data address), the secret for manual entry and the otpauth address. */
export interface MfaEnrolment {
  factorId: string;
  qrCode: string;
  secret: string;
  uri: string;
}
