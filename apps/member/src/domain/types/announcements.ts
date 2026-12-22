import type {
  AttachmentMeta,
  ID,
  ISODateTime,
  Locale,
  LocalizedText,
  PersonRef,
  Translations,
} from './common';
import type { TranslationState } from './translations';

/** Workflow: draft → submitted → published → archived (submitted → draft on rejection/withdrawal). */
export const ANNOUNCEMENT_STATUSES = ['draft', 'submitted', 'published', 'archived'] as const;
export type AnnouncementStatus = (typeof ANNOUNCEMENT_STATUSES)[number];

/**
 * 'europe' carries posts from DeMolay Europe (Region 10) to the whole membership: addressed and
 * authorised like national content, shown under its own feed filter.
 */
export const AUDIENCE_SCOPES = ['national', 'europe', 'chapter', 'multi_chapter'] as const;
export type AudienceScope = (typeof AUDIENCE_SCOPES)[number];

export const AUDIENCE_VISIBILITIES = ['all_members', 'leadership'] as const;
export type AudienceVisibility = (typeof AUDIENCE_VISIBILITIES)[number];

export interface Audience {
  scope: AudienceScope;
  /** [] for national and europe; [chapterId] for chapter; 2+ ids for multi_chapter. */
  chapterIds: ID[];
  /** 'leadership' = officers, advisors and national roles only. */
  visibility: AudienceVisibility;
}

export interface AnnouncementTranslation {
  title: string;
  summary: string;
  /** Plain text with blank-line paragraphs (no HTML). */
  body: string;
}

/**
 * A photo shown with the post in the member area (never on the public site). `src` is a downscaled
 * JPEG data URL made in the browser, an app-relative path for seeded images, or a signed `https:` URL. `alt` describes the
 * photo for screen readers; a post that is submitted or published needs it in both languages.
 */
export interface PostPhoto {
  id: ID;
  src: string;
  /**
   * Storage path in the `post-photos` bucket (`<postId>/<uuid>.<ext>`). Set by the database
   * adapter, where `src` is a short-lived signed URL; absent for a photo that has not been saved
   * (a data URL in `src`) and in demo mode.
   */
  storagePath?: string;
  width: number;
  height: number;
  alt: LocalizedText;
}

/**
 * Mirroring a post to the public news page (docs/BRIEF.md › Features, Phase 1). The author asks for
 * it; an adult signs it off. Nothing by a member under 18 reaches the public site without an adult
 * approving it, so `approvedBy` stays null until one does. Photos are never mirrored.
 */
export interface PublicMirror {
  requested: boolean;
  /** Who made the post public: the publisher, or the adult approver for an author under 18. */
  approvedBy: ID | null;
  approvedAt: ISODateTime | null;
}

/** Where a post stands with the public site: not asked for, waiting for an adult, or approved. */
export const PUBLIC_MIRROR_STATES = ['off', 'awaiting_adult', 'approved'] as const;
export type PublicMirrorState = (typeof PUBLIC_MIRROR_STATES)[number];

export interface Announcement {
  id: ID;
  status: AnnouncementStatus;
  audience: Audience;
  /** Owning chapter (chapter-scoped content) or null (national / multi-chapter content). */
  chapterId: ID | null;
  pinned: boolean;
  translations: Translations<AnnouncementTranslation>;
  translationStatus: Record<Locale, TranslationState>;
  authorId: ID;
  createdAt: ISODateTime;
  updatedAt: ISODateTime;
  submittedAt: ISODateTime | null;
  publishedAt: ISODateTime | null;
  archivedAt: ISODateTime | null;
  reviewerId: ID | null;
  /** Reviewer's note when returned to draft. */
  reviewNote: string | null;
  attachments: AttachmentMeta[];
  relatedIds: ID[];
  photos: PostPhoto[];
  publicMirror: PublicMirror;
}

/** Announcement as returned to the UI (joined author info + per-viewer read state). */
export interface AnnouncementView extends Announcement {
  author: PersonRef;
  reviewer: PersonRef | null;
  chapterName: LocalizedText | null;
  isRead: boolean;
  publicState: PublicMirrorState;
  /** Who signed the post off for the public site. */
  publicApprover: PersonRef | null;
  /**
   * The viewer may sign the post off for the public site (an adult holding post.approve for it).
   * Computed by the server, because ages are private.
   */
  canApprovePublic: boolean;
}

export const ANNOUNCEMENT_FEEDS = ['all', 'national', 'europe', 'chapter'] as const;
export type AnnouncementFeed = (typeof ANNOUNCEMENT_FEEDS)[number];

/** Member-facing feed (published + visible to the viewer only). */
export interface AnnouncementFeedQuery {
  feed?: AnnouncementFeed;
  search?: string;
  unreadOnly?: boolean;
  pinnedOnly?: boolean;
  limit?: number;
}

/** Management list (any status the viewer may manage). */
export interface ManagedAnnouncementQuery {
  status?: AnnouncementStatus | 'all';
  scope?: AudienceScope | 'all';
  /** Omit for all chapters. */
  chapterId?: ID;
  search?: string;
  authoredByMe?: boolean;
  /** Only what waits for this viewer: submissions to review and public sign-offs. */
  awaitingMyReview?: boolean;
}

export interface AnnouncementInput {
  translations: Translations<AnnouncementTranslation>;
  audience: Audience;
  pinned: boolean;
  attachments: AttachmentMeta[];
  relatedIds: ID[];
  photos: PostPhoto[];
  /** Ask for the post to appear on the public news page. */
  publicMirror: boolean;
}

/** Workflow actions; availability per subject comes from allowedAnnouncementTransitions(). */
export const ANNOUNCEMENT_ACTIONS = [
  'edit',
  'submit',
  'withdraw',
  'publish',
  'return_to_draft',
  'archive',
  'restore',
] as const;
export type AnnouncementAction = (typeof ANNOUNCEMENT_ACTIONS)[number];
