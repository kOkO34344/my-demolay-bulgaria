import type { ID, InvitationInput, InvitationPreview, InvitationView } from '@/domain';

/**
 * Invitations to join (docs/ROADMAP.md §4). Staff methods need roster management or account
 * approval for the chapter; `preview` is public and only answers to a valid link token.
 */
export interface InvitationRepository {
  /**
   * GET /api/v1/invitations — invitations for the chapters the subject may invite to, newest first.
   * Neither a token nor a link is in the list: the database keeps only a hash of the token.
   */
  list(): Promise<InvitationView[]>;

  /**
   * POST /api/v1/invitations — the result carries the one-time `token` and `link` (shown once; the
   * adapter also asks the `invitation-email` function to mail the link when it is deployed).
   * @throws ForbiddenError, ValidationError, ConflictError('invitations.errors.alreadyMember' |
   *   'invitations.errors.alreadyInvited').
   */
  create(input: InvitationInput): Promise<InvitationView>;

  /** POST /api/v1/invitations/{id}/revoke — the link stops working. */
  revoke(invitationId: ID): Promise<InvitationView>;

  /**
   * POST /api/v1/invitations/{id}/resend — a new link (shown once, in the result); the old link
   * stops working.
   * @throws NotFoundError, ConflictError('invitations.errors.notPending').
   */
  resend(invitationId: ID): Promise<InvitationView>;

  /**
   * GET /api/v1/invitations/by-token/{token} — public preview for the signup form (six fields,
   * nothing about the invitee but a masked email address).
   * @throws NotFoundError when the link is unknown, used, revoked or expired.
   */
  preview(token: string): Promise<InvitationPreview>;
}
