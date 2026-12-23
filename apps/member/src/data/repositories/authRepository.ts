import type { SessionEvent } from '@/data/supabase/session';
import type {
  LoginInput,
  PasswordChangeInput,
  PasswordResetInput,
  PasswordResetRequestInput,
  PasswordResetTicket,
  DemoPersonaId,
  MfaEnrolment,
  MfaState,
  Session,
} from '@/domain';

/**
 * What the session layer reports: the user signed out (here or in another tab), the account was
 * locked while a token was live, or the token was refreshed (a different user id means somebody
 * else is signed in now). Defined with the Supabase session code (M4a.3) and re-exported here.
 */
export type { SessionEvent } from '@/data/supabase/session';

/**
 * Authentication & session. In production the session is an HttpOnly, Secure, SameSite cookie set by
 * FastAPI; the client never sees tokens. All methods throw typed errors from '@/data/errors'.
 */
export interface AuthRepository {
  /**
   * POST /api/v1/auth/login
   * @throws ValidationError (missing fields), UnauthorizedError('invalid_credentials') — generic, no
   *   username enumeration — ForbiddenError('account_suspended' | 'account_pending'),
   *   RateLimitedError (lockout after 5 failed attempts in the session).
   */
  login(input: LoginInput): Promise<Session>;

  /** POST /api/v1/auth/logout */
  logout(): Promise<void>;

  /** GET /api/v1/auth/session — resolves null when nobody is signed in (never throws 401). */
  getSession(): Promise<Session | null>;

  /**
   * POST /api/v1/auth/password/change
   * @throws ValidationError({ currentPassword | newPassword: key }), UnauthorizedError
   */
  changePassword(input: PasswordChangeInput): Promise<void>;

  /**
   * POST /api/v1/auth/password/reset-request — always succeeds (no enumeration). The prototype
   * (`delivery: 'simulated'`) returns the one-time code to display on screen instead of emailing it;
   * the Supabase adapter emails it (`delivery: 'email'`, no code on the ticket).
   * @throws RateLimitedError, NetworkError
   */
  requestPasswordReset(input: PasswordResetRequestInput): Promise<PasswordResetTicket>;

  /**
   * POST /api/v1/auth/password/reset
   * @throws ValidationError({ code: 'common.errors.invalidResetCode' } | { newPassword: key })
   */
  resetPassword(input: PasswordResetInput): Promise<void>;

  /**
   * Optional: subscribes to session events (sign-out in another tab, a locked account, a token
   * refresh). Returns the unsubscribe function. Only the Supabase adapter implements it; the mock
   * session never ends on its own.
   */
  onSessionEvent?(listener: (event: SessionEvent) => void): () => void;

  /**
   * Two-step sign-in: what the app needs to pick a screen after the password step. The mock never
   * requires it.
   */
  getMfaState(): Promise<MfaState>;

  /** Starts enrolling an authenticator app: returns the QR image and the secret. Replaces an unfinished attempt. */
  startMfaEnrolment(): Promise<MfaEnrolment>;

  /**
   * Finishes the enrolment with the first code of the app. The session moves to aal2.
   * @throws ValidationError({ code: 'mfa.errors.invalidCode' }), RateLimitedError
   */
  verifyMfaEnrolment(factorId: string, code: string): Promise<void>;

  /**
   * The step after the password: checks a code of the enrolled app. The session moves to aal2.
   * @throws ValidationError({ code: 'mfa.errors.invalidCode' }), RateLimitedError
   */
  challengeMfa(code: string): Promise<void>;

  /**
   * PROTOTYPE ONLY — no production endpoint. Acts as a demo persona: overrides the effective member
   * type and roles (null = back to your own).
   * @throws ForbiddenError('demo_mode_disabled') when VITE_DEMO_MODE=false.
   */
  switchDemoRole(persona: DemoPersonaId | null): Promise<Session>;
}
