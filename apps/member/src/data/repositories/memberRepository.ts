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
  Paginated,
  SendMessageInput,
} from '@/domain';

/** Members, the privacy-safe directory and in-app messaging. */
export interface MemberRepository {
  /** GET /api/v1/members/me — the signed-in member incl. their own restricted fields. */
  getMe(): Promise<CurrentMember>;

  /**
   * PATCH /api/v1/members/me — ONLY bio, avatar, phone and privacy settings. Chapter, imported
   * position, role and scope are never editable by the member.
   */
  updateOwnProfile(input: OwnProfileUpdate): Promise<CurrentMember>;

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

  /** POST /api/v1/messages/{message_id}/read */
  markMessageRead(messageId: ID): Promise<void>;
}
