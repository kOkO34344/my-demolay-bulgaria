import type {
  CurrentMember,
  DirectoryEntry,
  ID,
  InAppMessageView,
  MemberDetail,
  MemberListQuery,
  MemberStatusChangeInput,
  MemberSummary,
  OwnProfileUpdate,
  PhoneChangeConfirmInput,
  PhoneChangeRequestInput,
  PhoneChangeTicket,
  Paginated,
  SendMessageInput,
} from '@/domain';

/** Members, the privacy-safe directory and in-app messaging. */
export interface MemberRepository {
  /** GET /api/v1/members/me — the signed-in member incl. their own restricted fields. */
  getMe(): Promise<CurrentMember>;

  /**
   * PATCH /api/v1/members/me — ONLY bio, avatar and privacy settings. Chapter, imported position,
   * role, scope and the phone number are never changed here (unknown keys are ignored).
   */
  updateOwnProfile(input: OwnProfileUpdate): Promise<CurrentMember>;

  /**
   * POST /api/v1/members/me/phone-change — stores the new number as pending with a one-time code
   * (valid 30 minutes, 5 attempts). The stored number is unchanged until it is confirmed. A new
   * request replaces an open one. Audited without the number.
   * @throws ValidationError for an invalid number.
   */
  requestPhoneChange(input: PhoneChangeRequestInput): Promise<PhoneChangeTicket>;

  /**
   * POST /api/v1/members/me/phone-change/confirm — replaces the number and sets `phoneVerifiedAt`.
   * Audited without the number.
   * @throws ValidationError on a wrong, expired or exhausted code, or when nothing is pending.
   */
  confirmPhoneChange(input: PhoneChangeConfirmInput): Promise<CurrentMember>;

  /**
   * GET /api/v1/members?search=&chapter_id=&role=&status=&page=&page_size=
   * Staff roster: requires `member.access.manage`; rows are limited to the chapters in that scope.
   * No contact data and no username. `chapter.directory.read` and `role.read` do not open it.
   * @throws ForbiddenError without `member.access.manage` anywhere.
   */
  list(query: MemberListQuery): Promise<Paginated<MemberSummary>>;

  /**
   * GET /api/v1/members/{user_id} — staff view (requires `member.access.manage` in the member's
   * chapter, or the caller's own record). `private` is null unless canViewMemberPrivateFields, and
   * `account.username` is null with it.
   * @throws NotFoundError when out of scope or unreadable (never reveals that the person exists).
   */
  get(userId: ID): Promise<MemberDetail>;

  /** GET /api/v1/chapters/{chapter_id}/directory — privacy-safe entries (chapter.read in scope). */
  directory(chapterId: ID): Promise<DirectoryEntry[]>;

  /**
   * POST /api/v1/members/{user_id}/status — change the account status (shared transition rule and
   * `canChangeMemberStatus`; the reason, 5 to 300 characters, goes into the audit entry only).
   * @throws ForbiddenError('self_action') for your own account, ('invalid_transition') for a move
   *   outside the table, ('role_escalation') when the target outranks the caller.
   */
  setStatus(input: MemberStatusChangeInput): Promise<MemberDetail>;

  /**
   * Disabled until Phase 3 (audit and adult-minor rules): always
   * @throws ForbiddenError('messaging_disabled').
   */
  sendMessage(input: SendMessageInput): Promise<InAppMessageView>;

  /** Disabled: always resolves to an empty list. */
  listMyMessages(): Promise<InAppMessageView[]>;

  /** POST /api/v1/messages/{message_id}/read. Messaging is disabled, so no message exists to mark. */
  markMessageRead(messageId: ID): Promise<void>;
}
