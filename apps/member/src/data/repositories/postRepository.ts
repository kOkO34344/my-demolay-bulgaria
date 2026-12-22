import type {
  AnnouncementFeedQuery,
  AnnouncementInput,
  AnnouncementView,
  ID,
  ISODateTime,
  ManagedAnnouncementQuery,
} from '@/domain';

/**
 * Announcements (news). Workflow: draft → submitted → published → archived, with
 * submitted → draft on return (reviewer) or withdraw (author). Every transition is checked with the
 * policy helpers (allowedAnnouncementTransitions) and recorded in the audit log.
 */
export interface PostRepository {
  /**
   * GET /api/v1/posts/feed?feed=all|national|europe|chapter&search=&unread_only=&pinned_only=&limit=
   * Published announcements visible to the subject; pinned first, then newest.
   */
  list(query?: AnnouncementFeedQuery): Promise<AnnouncementView[]>;

  /**
   * GET /api/v1/posts?status=&scope=&chapter_id=&search=&authored_by_me=&awaiting_my_review= —
   * management list (any status in scope). `authored_by_me` keeps the viewer's own posts;
   * `awaiting_my_review` keeps what waits for this viewer: submissions they may publish and
   * published posts they may sign off for the public site.
   */
  listManaged(query?: ManagedAnnouncementQuery): Promise<AnnouncementView[]>;

  /** GET /api/v1/posts/{post_id} — @throws NotFoundError when not visible. */
  get(postId: ID): Promise<AnnouncementView>;

  /** GET /api/v1/posts/{post_id}/related — visible related announcements. */
  getRelated(postId: ID): Promise<AnnouncementView[]>;

  /**
   * POST /api/v1/posts — creates a DRAFT. @throws ValidationError, ForbiddenError
   *
   * Where photos are written in a second step, `options.onDraft` gets the id of the stored draft
   * before that step. If the step fails, the caller saves again with `update` on that id: calling
   * `create` again would make a second draft.
   */
  create(
    input: AnnouncementInput,
    options?: { onDraft?: (postId: ID) => void },
  ): Promise<AnnouncementView>;

  /**
   * PUT /api/v1/posts/{post_id} — @throws ValidationError, ForbiddenError, and ConflictError
   * (`postsDb.errors.stale`) when `options.expectedUpdatedAt` is not the stored `updatedAt`
   * (someone else saved first).
   */
  update(
    postId: ID,
    input: AnnouncementInput,
    options?: { expectedUpdatedAt?: ISODateTime },
  ): Promise<AnnouncementView>;

  /** POST /api/v1/posts/{post_id}/submit — draft → submitted */
  submit(postId: ID): Promise<AnnouncementView>;

  /** POST /api/v1/posts/{post_id}/withdraw — submitted → draft (author) */
  withdraw(postId: ID): Promise<AnnouncementView>;

  /** POST /api/v1/posts/{post_id}/publish — draft|submitted → published (notifies the audience) */
  publish(postId: ID): Promise<AnnouncementView>;

  /** POST /api/v1/posts/{post_id}/return — submitted → draft with a reviewer note */
  returnToDraft(postId: ID, note: string): Promise<AnnouncementView>;

  /** POST /api/v1/posts/{post_id}/archive — published → archived */
  archive(postId: ID): Promise<AnnouncementView>;

  /** POST /api/v1/posts/{post_id}/restore — archived → draft */
  restore(postId: ID): Promise<AnnouncementView>;

  /**
   * POST /api/v1/posts/{post_id}/approve-public — an adult approver signs a published post off for
   * the public news page (needed when the author is under 18). @throws ForbiddenError
   */
  approvePublic(postId: ID): Promise<AnnouncementView>;

  /** PUT /api/v1/posts/{post_id}/read — marks as read for the subject (idempotent; only a published post can be read). */
  markRead(postId: ID): Promise<void>;
}
