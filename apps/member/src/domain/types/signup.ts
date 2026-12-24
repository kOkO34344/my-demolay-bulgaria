import type { MemberType } from './access';
import type { ID, ISODate, ISODateTime, LocalizedText, PersonRef } from './common';
import { LAUNCH_LEGAL_VERSION } from './legal';
import type { ConsentKind, ConsentRecord } from './members';

/**
 * Open signup and administrator verification (docs/BRIEF.md › Login). Signup captures member type,
 * DeM ID (or the linked child for parents), date of birth, chapter, email and phone (both verified)
 * and the signed privacy notice, terms and photo consent with version and timestamp. The account
 * then stays `pending` until an administrator verifies it against the member list.
 */

/**
 * Version of each consent document shown at signup: the launch version (M2i). The texts are the
 * files in `src/content/legal`; bump the version when a signed text changes.
 */
export const CONSENT_DOCUMENT_VERSIONS: Record<ConsentKind, string> = {
  privacy: LAUNCH_LEGAL_VERSION,
  terms: LAUNCH_LEGAL_VERSION,
  photo: LAUNCH_LEGAL_VERSION,
};

/**
 * Consents without which no account is created. The single consent box (owner, 2026-12-22,
 * decision R4) sends `privacy`, `terms` and `photo` all true and the rows are written as one batch;
 * until the sign-up screen has the one box (M2d.4) the schema keeps requiring the first two only.
 */
export const REQUIRED_CONSENTS: readonly ConsentKind[] = ['privacy', 'terms'];

/** Public data the signup form needs before anyone is signed in. */
export interface SignupOptions {
  chapters: Array<{ id: ID; name: LocalizedText }>;
  consentVersions: Record<ConsentKind, string>;
}

export interface SignupInput {
  memberType: MemberType;
  firstName: string;
  lastName: string;
  /** Becomes the sign-in username. */
  email: string;
  phone: string;
  birthDate: ISODate;
  chapterId: ID;
  /** DeMolay International member id — active members, seniors and advisors. */
  demId: string | null;
  /** Parents: the DeM ID of the member they are the parent of. */
  childDemId: string | null;
  password: string;
  consents: Record<ConsentKind, boolean>;
  /** Set when signing up from an invitation link. SQL then takes type, email and chapter from the invitation. */
  invitationToken?: string | null;
  /** The interface language when the signup starts: the language of the member's messages (decision 42). */
  language?: 'bg' | 'en';
  /**
   * The parent's email, required when the person is under 18 (and different from `email`). Used
   * only to invite the parent of a minor's claim.
   */
  parentEmail?: string | null;
}

/** Issued after the details are accepted: codes to confirm the email address and phone. */
export interface SignupTicket {
  signupId: ID;
  email: string;
  phone: string;
  /** `simulated`: the prototype shows the codes on screen. `email_sms`: a real email and SMS went out. */
  delivery: 'simulated' | 'email_sms';
  /** False when no phone code was sent (email code only): the form asks for the email code alone. */
  phoneCode: boolean;
  /** Only with `delivery: 'simulated'`; the email code is always required, also for invitations. */
  simulatedEmailCode?: string;
  simulatedPhoneCode?: string;
  expiresAt: ISODateTime;
}

export interface SignupVerifyInput {
  signupId: ID;
  emailCode: string;
  /** Absent when the ticket said no phone code was sent. */
  phoneCode?: string;
}

/**
 * Returned for every correct pair of codes, including when the email already had an account (that
 * owner would be told by email instead), so the response never reveals who is registered.
 */
export interface SignupResult {
  /** "active" only for an invitation from someone who may approve accounts. */
  status: 'pending_verification' | 'active';
  /** The mock has a username; SQL has none (people sign in with their email address). */
  username?: string;
}

/** Server-side record kept while an account waits for an administrator. */
export interface SignupRequest {
  /** = userId */
  id: ID;
  userId: ID;
  submittedAt: ISODateTime;
  emailVerifiedAt: ISODateTime;
  /** Null when the phone was saved without a code (email code only). */
  phoneVerifiedAt: ISODateTime | null;
  /** DeM ID as entered (non-parents). Copied to the profile on approval. */
  claimedDemId: string | null;
  /** Parents: the child's DeM ID as entered. Resolved to a link on approval. */
  childDemId: string | null;
  /** Who invited them, when they came through an invitation. */
  invitedBy: ID | null;
  /** A minor's parent email (M2d); kept so the verifier can pair the child with the parent. */
  parentEmail?: string | null;
}

export interface VerificationChildCheck {
  found: boolean;
  inVerifierScope: boolean;
  personRef?: PersonRef;
  chapterId?: ID;
}

/** Automatic checks shown to the verifier. They inform the decision; they never make it. */
export interface VerificationChecks {
  /** Age on the day of review, or null when unknown. */
  age: number | null;
  /** i18n key when the age does not fit the member type (blocking or not), else null. */
  ageProblem: string | null;
  /** Another account already holds this DeM ID. */
  demIdHolder: PersonRef | null;
  /**
   * Parents: null when no child DeM ID was given; otherwise whether a member holds it and whether
   * that member is in the verifier's scope (the person and chapter only show inside the scope).
   */
  child: VerificationChildCheck | null;
}

/** One pending account in the verification queue. */
export interface VerificationRequestView {
  userId: ID;
  displayName: LocalizedText;
  memberType: MemberType;
  chapterId: ID;
  email: string | null;
  phone: string | null;
  birthDate: ISODate | null;
  consents: ConsentRecord[];
  claimedDemId: string | null;
  childDemId: string | null;
  submittedAt: ISODateTime;
  emailVerifiedAt: ISODateTime | null;
  phoneVerifiedAt: ISODateTime | null;
  invitedBy: PersonRef | null;
  checks: VerificationChecks;
}

export const VERIFICATION_DECISIONS = ['approve', 'reject'] as const;
export type VerificationDecision = (typeof VERIFICATION_DECISIONS)[number];

export interface VerificationDecisionInput {
  userId: ID;
  decision: VerificationDecision;
  /** Required when rejecting; recorded in the audit log. */
  reason: string;
}

/** Outcome of a decision. A rejected account is deleted, so only the name remains. */
export interface VerificationDecisionResult {
  userId: ID;
  decision: VerificationDecision;
  displayName: LocalizedText;
}
