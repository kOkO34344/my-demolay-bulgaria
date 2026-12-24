/**
 * Pure helpers for the officer workspace: which cards exist, in which order, which permission
 * opens each one, and how the open items are counted. No React.
 */
import type { Announcement, Permission, ResourceView } from '@/domain';

export const CARD_IDS = [
  'awaitingReview',
  'attendance',
  'draftEvents',
  'newAccounts',
  'resourcesReview',
  'invitations',
  'helpdesk',
  'myPosts',
  'chapter',
] as const;
export type WorkspaceCardId = (typeof CARD_IDS)[number];

/** Urgency order: what blocks other people comes first. */
export const cardOrder: readonly WorkspaceCardId[] = CARD_IDS;

/** Cards that count open items (the chapter glance has no count). */
export type CountedCardId = Exclude<WorkspaceCardId, 'chapter'>;
export type WorkspaceCounts = Partial<Record<CountedCardId, number | null>>;

/** Any locale of the resource waits for a translation review. */
export function needsReview(resource: Pick<ResourceView, 'translationStatus'>): boolean {
  return Object.values(resource.translationStatus).some((state) => state === 'needs_review');
}

/** A draft that a reviewer sent back to its author. */
export function isReturnedPost(post: Pick<Announcement, 'status' | 'reviewNote'>): boolean {
  return post.status === 'draft' && post.reviewNote !== null;
}

interface CardGateOptions {
  can: (permission: Permission) => boolean;
  canInviteAnywhere: boolean;
}

/** The cards one viewer may see, in `cardOrder`. Each card needs its own permission. */
export function visibleCards({ can, canInviteAnywhere }: CardGateOptions): WorkspaceCardId[] {
  const gates: Record<WorkspaceCardId, boolean> = {
    awaitingReview: can('post.approve'),
    attendance: can('attendance.manage'),
    draftEvents: can('event.update'),
    newAccounts: can('account.verify'),
    resourcesReview: can('resource.update') || can('resource.upload'),
    invitations: canInviteAnywhere,
    helpdesk: can('helpdesk.answer'),
    // 'translation.create' stands for "holds an office that writes posts" (policy.ts OFFICE_PERMISSION).
    myPosts: can('translation.create'),
    chapter: can('chapter.read'),
  };
  return cardOrder.filter((id) => gates[id]);
}

/** Number of open items over all cards that reported a count (errors and loading count as 0). */
export function totalAttention(counts: WorkspaceCounts): number {
  return Object.values(counts).reduce<number>((sum, count) => sum + (count ?? 0), 0);
}
