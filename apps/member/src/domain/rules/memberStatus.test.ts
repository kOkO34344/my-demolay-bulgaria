import { describe, expect, it } from 'vitest';

import type { AccountStatus } from '@/domain';

import {
  allowedNextStatuses,
  isKnownTransition,
  isStatusTransitionAllowed,
  type StatusTransitionContext,
} from './memberStatus';

const STAFF: StatusTransitionContext = { national: false, verifier: false };
const NATIONAL: StatusTransitionContext = { national: true, verifier: false };
const VERIFIER: StatusTransitionContext = { national: true, verifier: true };

describe('account status transitions', () => {
  it('pins the full table', () => {
    const statuses: AccountStatus[] = ['active', 'suspended', 'expelled', 'pending'];
    const known = statuses.flatMap((from) =>
      statuses.filter((to) => isKnownTransition(from, to)).map((to) => `${from}>${to}`),
    );
    expect(known.sort()).toEqual(
      [
        'active>suspended',
        'active>expelled',
        'suspended>active',
        'suspended>expelled',
        'expelled>active',
        'pending>active',
      ].sort(),
    );
  });

  it('nothing moves to pending and pending never moves to suspended or expelled', () => {
    for (const from of ['active', 'suspended', 'expelled', 'pending'] as const) {
      expect(isStatusTransitionAllowed(from, 'pending', VERIFIER)).toBe(false);
    }
    expect(isStatusTransitionAllowed('pending', 'suspended', VERIFIER)).toBe(false);
    expect(isStatusTransitionAllowed('pending', 'expelled', VERIFIER)).toBe(false);
  });

  it('pending to active needs account.verify', () => {
    expect(isStatusTransitionAllowed('pending', 'active', STAFF)).toBe(false);
    expect(isStatusTransitionAllowed('pending', 'active', NATIONAL)).toBe(false);
    expect(isStatusTransitionAllowed('pending', 'active', VERIFIER)).toBe(true);
  });

  it('expelled to active is national only', () => {
    expect(isStatusTransitionAllowed('expelled', 'active', STAFF)).toBe(false);
    expect(isStatusTransitionAllowed('expelled', 'active', NATIONAL)).toBe(true);
  });

  it('a suspended account offers both reactivate and expel to chapter staff', () => {
    expect(allowedNextStatuses('suspended', STAFF)).toEqual(['active', 'expelled']);
    expect(allowedNextStatuses('active', STAFF)).toEqual(['suspended', 'expelled']);
    expect(allowedNextStatuses('expelled', STAFF)).toEqual([]);
    expect(allowedNextStatuses('pending', STAFF)).toEqual([]);
    expect(allowedNextStatuses('pending', VERIFIER)).toEqual(['active']);
  });
});
