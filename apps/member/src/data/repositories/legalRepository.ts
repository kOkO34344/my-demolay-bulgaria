import type {
  AcceptCurrentInput,
  ConsentStatus,
  ParentRenewInput,
  ParentRenewResult,
} from '@/domain';

/**
 * Accepting the current legal documents again (M2i.4). The database never locks a stale account:
 * the app gate asks `consentStatus()` on every load of the signed-in shell.
 */
export interface LegalRepository {
  /**
   * `consent_status()` — what the signed-in person has accepted against the current versions.
   * @throws UnauthorizedError when signed out; ForbiddenError without a member row.
   */
  consentStatus(): Promise<ConsentStatus>;

  /**
   * `consent_accept_current(p_kinds, p_photo, p_request_id)` — accepts every stale required kind
   * (all of them must be listed) and may record the photo choice. Audited; a repeated request id
   * is a replay.
   * @throws ForbiddenError for a suspended or expelled account;
   *   ValidationError `dbCore.errors.invalidInput` for no kinds and no photo, or a kind other than privacy and terms;
   *   ConflictError `legalDb.errors.parentMustAccept` for a person under 14;
   *   ValidationError `legalDb.errors.allRequired` when a stale kind is not listed.
   */
  acceptCurrent(input: AcceptCurrentInput): Promise<ConsentStatus>;

  /**
   * `parent_consent_renew(p_child_id, p_request_id, p_photo)` — a linked parent records the current
   * required consents for a child under 14 (and the photo choice if sent). Audited.
   * @throws ForbiddenError when the caller is not a parent; NotFoundError for a child who is not theirs;
   *   ConflictError `peopleDb.errors.childGivesOwnConsent` at 14 or more, `legalDb.errors.nothingToRenew`
   *   when nothing is stale.
   */
  parentRenew(input: ParentRenewInput): Promise<ParentRenewResult>;
}
