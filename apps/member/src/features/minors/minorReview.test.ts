import { describe, expect, it } from 'vitest';

import type { MinorReviewItem } from '@/domain/types/people';

import {
  canApprove,
  firstNameOf,
  parentCandidates,
  reviewCounts,
  scopeProblem,
  sortReviews,
} from './minorReview';

const item = (over: Partial<MinorReviewItem>): MinorReviewItem => ({
  childId: 'c1',
  childName: { en: 'Asen Popov', bg: 'Асен Попов' },
  childChapterId: 'ch-a',
  childAge: 15,
  parentId: null,
  parentName: null,
  parentChapterId: null,
  parentAccountExists: false,
  parentConsentGiven: false,
  parentEmailDomain: 'example.test',
  status: 'waiting_parent',
  submittedAt: '2026-12-01T10:00:00.000Z',
  ...over,
});

describe('minor review helpers', () => {
  it('approves only a ready item', () => {
    expect(canApprove('ready')).toBe(true);
    expect(canApprove('waiting_consent')).toBe(false);
    expect(canApprove('waiting_parent')).toBe(false);
  });

  it('names the chapter the reviewer lacks', () => {
    const both = item({ parentChapterId: 'ch-b' });
    expect(scopeProblem(() => true, both)).toBeNull();
    expect(scopeProblem((id) => id === 'ch-b', both)).toBe('child');
    expect(scopeProblem((id) => id === 'ch-a', both)).toBe('parent');
    // No parent account yet: only the child's chapter counts.
    expect(scopeProblem((id) => id === 'ch-a', item({}))).toBeNull();
  });

  it('puts ready first, then oldest first, and counts them', () => {
    const items = [
      item({ childId: 'a', status: 'waiting_parent', submittedAt: '2026-12-01T10:00:00.000Z' }),
      item({ childId: 'b', status: 'ready', submittedAt: '2026-12-03T10:00:00.000Z' }),
      item({ childId: 'c', status: 'waiting_consent', submittedAt: '2026-12-02T10:00:00.000Z' }),
    ];
    expect(sortReviews(items).map((i) => i.childId)).toEqual(['b', 'c', 'a']);
    expect(reviewCounts(items)).toEqual({ total: 3, ready: 1, waiting: 2 });
  });

  it('lists each known parent once and leaves out the child’s own', () => {
    const parent = {
      parentId: 'p1',
      parentName: { en: 'Pavel Ivanov', bg: 'Павел Иванов' },
      parentChapterId: 'ch-a',
    };
    const items = [
      item({ childId: 'a', ...parent }),
      item({ childId: 'b', ...parent }),
      item({ childId: 'c' }),
    ];
    expect(parentCandidates(items, 'c').map((p) => p.id)).toEqual(['p1']);
    expect(parentCandidates(items, 'a')).toEqual([]);
  });

  it('takes the first word as the first name', () => {
    expect(firstNameOf('  Asen  Popov ')).toBe('Asen');
    expect(firstNameOf('')).toBe('');
  });
});
