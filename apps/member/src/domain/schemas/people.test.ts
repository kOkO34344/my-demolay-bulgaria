import { describe, expect, it } from 'vitest';

import {
  claimConfirmSchema,
  enrichmentInputSchema,
  minorDecisionSchema,
  personQuerySchema,
  personUpdateSchema,
  waveAssignSchema,
  waveFilterSchema,
  waveNumberSchema,
} from './people';

const long = (n: number) => 'x'.repeat(n);

describe('people schemas', () => {
  it('accepts waves 1 to 3 only', () => {
    expect(waveNumberSchema.safeParse(2).success).toBe(true);
    expect(waveNumberSchema.safeParse(0).success).toBe(false);
    expect(waveNumberSchema.safeParse(4).success).toBe(false);
  });

  it('validates a person query and refuses a page size over 100', () => {
    expect(personQuerySchema.safeParse({ page: 1, pageSize: 50, wave: 'none' }).success).toBe(true);
    expect(personQuerySchema.safeParse({ pageSize: 101 }).success).toBe(false);
    expect(personQuerySchema.safeParse({ claimState: 'nope' }).success).toBe(false);
  });

  it('strips unknown keys from an update, so restricted data cannot be written', () => {
    const parsed = personUpdateSchema.safeParse({ firstNameEn: 'Asen', beliefAnswer: 'x' });
    expect(parsed.success).toBe(true);
    if (parsed.success) expect(parsed.data).not.toHaveProperty('beliefAnswer');
  });

  it('normalizes the claim form: lower-cases the parent email, refuses a bad phone and email', () => {
    const ok = claimConfirmSchema.safeParse({ parentEmail: ' Parent@Example.Test ' });
    expect(ok.success && ok.data.parentEmail).toBe('parent@example.test');
    expect(claimConfirmSchema.safeParse({ parentEmail: 'not-an-email' }).success).toBe(false);
    expect(claimConfirmSchema.safeParse({ phone: 'abc' }).success).toBe(false);
    expect(claimConfirmSchema.safeParse({ corrections: long(501) }).success).toBe(false);
  });

  it('needs at least one enrichment answer and 50 to 500 characters each', () => {
    expect(enrichmentInputSchema.safeParse({}).success).toBe(false);
    expect(enrichmentInputSchema.safeParse({ interestsText: 'too short' }).success).toBe(false);
    expect(enrichmentInputSchema.safeParse({ interestsText: long(501) }).success).toBe(false);
    expect(enrichmentInputSchema.safeParse({ interestsText: long(50) }).success).toBe(true);
    expect(
      enrichmentInputSchema.safeParse({ socialMedia: [{ network: 'Example', handle: '@example' }] })
        .success,
    ).toBe(true);
  });

  it('needs a reason of 5 characters to reject a minor', () => {
    expect(minorDecisionSchema.safeParse({ childId: 'u-1', decision: 'approve' }).success).toBe(
      true,
    );
    expect(minorDecisionSchema.safeParse({ childId: 'u-1', decision: 'reject' }).success).toBe(
      false,
    );
    expect(
      minorDecisionSchema.safeParse({ childId: 'u-1', decision: 'reject', reason: 'Not a member' })
        .success,
    ).toBe(true);
  });

  it('limits a wave filter to five people and an assignment to 200', () => {
    expect(waveFilterSchema.safeParse({ personIds: ['a', 'b', 'c', 'd', 'e'] }).success).toBe(true);
    expect(waveFilterSchema.safeParse({ personIds: ['a', 'b', 'c', 'd', 'e', 'f'] }).success).toBe(
      false,
    );
    expect(waveAssignSchema.safeParse({ ids: [], wave: 1 }).success).toBe(false);
    expect(waveAssignSchema.safeParse({ ids: ['a'], wave: null }).success).toBe(true);
    expect(
      waveAssignSchema.safeParse({ ids: Array.from({ length: 201 }, (_, i) => `p${i}`), wave: 1 })
        .success,
    ).toBe(false);
  });
});
