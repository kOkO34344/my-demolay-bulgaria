import type { ID, ISODate, ISODateTime, LocalizedText } from './common';
import type { DirectoryEntry } from './members';

export const CHAPTER_STATUSES = ['active', 'inactive'] as const;
export type ChapterStatus = (typeof CHAPTER_STATUSES)[number];

/**
 * `chapter` is a real local chapter; `at_large` and `national_staff` are the hidden national
 * placeholders that hold people with no local chapter (decision 4). Every listing a person picks
 * from and every chapter count shows kind `chapter` only.
 */
export const CHAPTER_KINDS = ['chapter', 'at_large', 'national_staff'] as const;
export type ChapterKind = (typeof CHAPTER_KINDS)[number];

export interface MeetingInfo {
  /** e.g. "Every second Thursday, 18:30" / "Всеки втори четвъртък, 18:30 ч." */
  schedule: LocalizedText;
  venue: LocalizedText;
  address: LocalizedText;
  notes: LocalizedText | null;
}

/** A local chapter ("Обител" in Bulgarian). */
export interface Chapter {
  id: ID;
  slug: string;
  name: LocalizedText;
  city: LocalizedText;
  description: LocalizedText;
  foundedAt: ISODate | null;
  /** Null for readers without `chapter.read` in this chapter (names are public, details are not). */
  meeting: MeetingInfo | null;
  status: ChapterStatus;
  /** Absent reads as `chapter` (the database adapter does not send it before M2d.9). */
  kind?: ChapterKind;
  /** True when the chapter name is invented for the demo (not a verified real chapter). */
  isFictional: boolean;
  imageUrl: string | null;
  createdAt: ISODateTime;
  updatedAt: ISODateTime;
}

export interface ChapterDetail extends Chapter {
  /** Officers and advisors (privacy-safe entries). */
  leaders: DirectoryEntry[];
  /**
   * The number of active members (the database counts active accounts only, so nothing about
   * suspended or pending people can be derived).
   */
  memberCount: number;
}

/**
 * Operational summary per chapter (no vanity metrics). `activeMemberCount`, `leaderCount` and
 * `upcomingEventCount` go to every reader of the chapter. The other fields are reduced for subjects
 * without `chapter.directory.read` in that chapter: `memberCount` equals `activeMemberCount` and
 * the nullable fields are `null`.
 */
export interface ChapterSummary {
  chapterId: ID;
  name: LocalizedText;
  status: ChapterStatus;
  memberCount: number;
  activeMemberCount: number;
  leaderCount: number;
  /** Null only where the count is derived from the event list and that list is not available. */
  upcomingEventCount: number | null;
  publishedAnnouncementCount30d: number | null;
  pendingApprovalCount: number | null;
  lastActivityAt: ISODateTime | null;
}

export interface ChapterInput {
  slug: string;
  name: LocalizedText;
  city: LocalizedText;
  description: LocalizedText;
  foundedAt: ISODate | null;
  meeting: MeetingInfo;
  status: ChapterStatus;
  imageUrl: string | null;
}
