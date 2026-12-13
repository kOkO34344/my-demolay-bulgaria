import type { ID, ISODate, ISODateTime, LocalizedText } from './common';
import type { DirectoryEntry } from './members';

export const CHAPTER_STATUSES = ['active', 'inactive'] as const;
export type ChapterStatus = (typeof CHAPTER_STATUSES)[number];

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
  meeting: MeetingInfo;
  status: ChapterStatus;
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
   * Total accounts for subjects with `chapter.directory.read` in this chapter; the number of
   * active members for everyone else (so "members minus active members" reveals nothing).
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
  upcomingEventCount: number;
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
