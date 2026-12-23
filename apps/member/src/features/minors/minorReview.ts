import type { ID, LocalizedText } from '@/domain';
import type { MinorReviewItem, MinorReviewStatus } from '@/domain/types/people';

/**
 * Pure helpers of the minors review (M2d.8). Nothing here touches the data layer, and nothing
 * here produces text with a personal value in it.
 */

/** Statuses an administrator can still act on. */
export const OPEN_STATUSES: readonly MinorReviewStatus[] = [
  'waiting_parent',
  'waiting_consent',
  'ready',
];

/** Approve is enabled only when the status is `ready`. */
export function canApprove(status: MinorReviewStatus): boolean {
  return status === 'ready';
}

/** Which of the two chapters the reviewer may not verify in; null when both are in scope. */
export type ScopeProblem = 'child' | 'parent';

/**
 * `canVerifyIn` is `can(subject, 'account.verify', { chapterId })`; it has to hold over both chapters, the child's and the parent's. A parent who has
 * not signed up yet has no chapter, so only the child's counts. The repository checks it again.
 */
export function scopeProblem(
  canVerifyIn: (chapterId: ID) => boolean,
  item: Pick<MinorReviewItem, 'childChapterId' | 'parentChapterId'>,
): ScopeProblem | null {
  if (!canVerifyIn(item.childChapterId)) return 'child';
  if (item.parentChapterId && !canVerifyIn(item.parentChapterId)) return 'parent';
  return null;
}

/** Pending items first by readiness (ready, then waiting for consent, then for the parent), oldest first. */
const RANK: Record<MinorReviewStatus, number> = {
  ready: 0,
  waiting_consent: 1,
  waiting_parent: 2,
  approved: 3,
  rejected: 4,
};

export function sortReviews(items: readonly MinorReviewItem[]): MinorReviewItem[] {
  return [...items].sort(
    (a, b) => RANK[a.status] - RANK[b.status] || a.submittedAt.localeCompare(b.submittedAt),
  );
}

export interface ReviewCounts {
  total: number;
  ready: number;
  waiting: number;
}

export function reviewCounts(items: readonly MinorReviewItem[]): ReviewCounts {
  const ready = items.filter((item) => item.status === 'ready').length;
  return { total: items.length, ready, waiting: items.length - ready };
}

export interface ParentCandidate {
  id: ID;
  name: LocalizedText;
  chapterId: ID;
}

/** The parent accounts already known from the list, once each, that could also be linked to this child. */
export function parentCandidates(
  items: readonly MinorReviewItem[],
  childId: ID,
): ParentCandidate[] {
  const seen = new Map<ID, ParentCandidate>();
  for (const item of items) {
    if (item.parentId && item.parentName && item.parentChapterId) {
      seen.set(item.parentId, {
        id: item.parentId,
        name: item.parentName,
        chapterId: item.parentChapterId,
      });
    }
  }
  const own = items.find((item) => item.childId === childId)?.parentId;
  if (own) seen.delete(own);
  return [...seen.values()];
}

/** The first word of a name, for "on behalf of …". */
export function firstNameOf(name: string): string {
  return name.trim().split(/\s+/)[0] ?? '';
}

/** The known parents plus the active parent accounts of the roster, once each, never the child's own. */
export function mergeCandidates(
  known: readonly ParentCandidate[],
  roster: ReadonlyArray<{ userId: ID; displayName: LocalizedText; chapterId: ID }>,
  excludeId: ID | null,
): ParentCandidate[] {
  const merged = new Map<ID, ParentCandidate>();
  for (const parent of known) merged.set(parent.id, parent);
  for (const member of roster) {
    if (!merged.has(member.userId)) {
      merged.set(member.userId, {
        id: member.userId,
        name: member.displayName,
        chapterId: member.chapterId,
      });
    }
  }
  if (excludeId) merged.delete(excludeId);
  return [...merged.values()];
}
