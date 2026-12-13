import { describe, expect, it } from 'vitest';

import type { Permission } from '@/domain';

import {
  cardOrder,
  isReturnedPost,
  needsReview,
  totalAttention,
  visibleCards,
} from './workspaceView';

describe('needsReview', () => {
  it('is true when any locale waits for review', () => {
    expect(needsReview({ translationStatus: { en: 'reviewed', bg: 'needs_review' } })).toBe(true);
    expect(needsReview({ translationStatus: { en: 'needs_review', bg: 'reviewed' } })).toBe(true);
  });
  it('is false when every locale is reviewed or missing', () => {
    expect(needsReview({ translationStatus: { en: 'reviewed', bg: 'missing' } })).toBe(false);
    expect(needsReview({ translationStatus: { en: 'reviewed', bg: 'reviewed' } })).toBe(false);
  });
});

describe('isReturnedPost', () => {
  it('is a draft that carries a reviewer note', () => {
    expect(isReturnedPost({ status: 'draft', reviewNote: 'Add the cost.' })).toBe(true);
    expect(isReturnedPost({ status: 'draft', reviewNote: null })).toBe(false);
    expect(isReturnedPost({ status: 'submitted', reviewNote: 'Old note' })).toBe(false);
  });
});

describe('cardOrder and visibleCards', () => {
  it('orders the cards by urgency with the chapter glance last', () => {
    expect(cardOrder[0]).toBe('awaitingReview');
    expect(cardOrder.at(-1)).toBe('chapter');
    expect(cardOrder.indexOf('attendance')).toBeLessThan(cardOrder.indexOf('draftEvents'));
    expect(cardOrder.indexOf('helpdesk')).toBeLessThan(cardOrder.indexOf('myPosts'));
  });

  it('shows each card only when its own permission holds, in cardOrder', () => {
    const held = new Set<Permission>(['attendance.manage', 'chapter.read']);
    expect(visibleCards({ can: (p) => held.has(p), canInviteAnywhere: false })).toEqual([
      'attendance',
      'chapter',
    ]);
    expect(visibleCards({ can: () => false, canInviteAnywhere: true })).toEqual(['invitations']);
    expect(visibleCards({ can: () => false, canInviteAnywhere: false })).toEqual([]);
  });

  it('opens the documents card with either document permission', () => {
    expect(visibleCards({ can: (p) => p === 'resource.upload', canInviteAnywhere: false })).toEqual(
      ['resourcesReview'],
    );
    expect(visibleCards({ can: (p) => p === 'resource.update', canInviteAnywhere: false })).toEqual(
      ['resourcesReview'],
    );
  });
});

describe('totalAttention', () => {
  it('adds the counts and ignores cards that failed or have not loaded', () => {
    expect(totalAttention({})).toBe(0);
    expect(totalAttention({ awaitingReview: 3, attendance: 1, helpdesk: null })).toBe(4);
  });
});
