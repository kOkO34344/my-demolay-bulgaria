import type { MemberType } from './access';
import type { ID, ISODateTime, LocalizedText, PersonRef } from './common';

/**
 * Invitation by an administrator or officer — the second route in (docs/BRIEF.md › Login,
 * docs/ROADMAP.md §4 "Invite friends"). The invitee finishes the normal signup; the member type,
 * email and chapter come from the invitation. Both the email code and the SMS code are still
 * required. When the inviter may approve accounts (account.verify) the account opens at
 * once, otherwise it joins the verification queue like any signup.
 */

/** `staff` is an invitation by an officer; `claim` binds a link to one pre-loaded person; `minor_claim` invites a minor's parent. */
export const INVITATION_KINDS = ['staff', 'claim', 'minor_claim'] as const;
export type InvitationKind = (typeof INVITATION_KINDS)[number];

export const INVITATION_STATUSES = ['pending', 'accepted', 'revoked', 'expired'] as const;
export type InvitationStatus = (typeof INVITATION_STATUSES)[number];

/** Days an invitation link stays valid. */
export const INVITATION_TTL_DAYS = 14;

/** Days a claim link (a wave's invitation, or a parent's) stays valid. */
export const CLAIM_TTL_DAYS = 30;

export interface Invitation {
  id: ID;
  /** Secret part of the link (/invite/<token>). */
  token: string;
  email: string;
  /** Empty for a parent invited by a minor's claim: the sign-up form asks for the names. */
  firstName: string;
  lastName: string;
  memberType: MemberType;
  chapterId: ID;
  demId: string | null;
  childDemId: string | null;
  invitedBy: ID;
  /** Absent reads as `staff`. */
  kind?: InvitationKind;
  /** The person record a `claim` link is bound to. */
  personId?: ID | null;
  /** The child of a `minor_claim` invitation (the inviter is the child). */
  childUserId?: ID | null;
  /** The inviter could approve accounts, so acceptance opens the account directly. */
  preApproved: boolean;
  createdAt: ISODateTime;
  expiresAt: ISODateTime;
  /** Stored states only; "expired" is derived from expiresAt. */
  status: Exclude<InvitationStatus, 'expired'>;
  acceptedAt: ISODateTime | null;
  acceptedUserId: ID | null;
  revokedAt: ISODateTime | null;
}

/** Staff view of an invitation (the token is only returned to the inviter's scope). */
export interface InvitationView extends Omit<Invitation, 'status' | 'token'> {
  status: InvitationStatus;
  inviter: PersonRef;
  chapterName: LocalizedText | null;
  /** Only in the result of `create` and `resend`: the database keeps a hash, never the token. */
  token?: string;
  /** In-app path of the link to share; only in the result of `create` and `resend`. */
  link?: string;
}

export interface InvitationInput {
  email: string;
  firstName: string;
  lastName: string;
  memberType: MemberType;
  chapterId: ID;
  demId: string | null;
  childDemId: string | null;
}

/**
 * What the person following the link sees before signing up (logic bug 8: nothing about the
 * invitee beyond a masked email address). Type, chapter and email come from the invitation at
 * signup, never from what is typed.
 */
export interface InvitationPreview {
  valid: true;
  chapterName: LocalizedText;
  memberType: MemberType;
  inviterName: LocalizedText;
  expiresAt: ISODateTime;
  /** The invited address with its local part hidden, e.g. `a***@example.org`. */
  emailHint: string;
  kind: InvitationKind;
  /** The person has no birth date on file: the claim form asks for it. */
  needsBirthDate: boolean;
  /** Under 18 on the Sofia date (or unknown for an active member who must say). Never a birth date. */
  isMinor: boolean;
  /** Under 14: a parent gives the consents. */
  underParentConsentAge: boolean;
  /** The claim must carry a parent email (below 18). */
  requiresParentEmail: boolean;
  /** First name of the person a claim is for; null for a staff invitation. */
  firstName: string | null;
}
