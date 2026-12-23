/// <reference types="node" />
/** M2d.9 integration test: the claim and enrichment reads and writes of a signed-in member. */
import { afterAll, describe, expect, it } from 'vitest';

import { NotFoundError } from '@/data/errors';
import { idempotent } from '@/data/requestId';

import { disposeAll, signIn } from '../testing/peopleStack';

afterAll(() => disposeAll());

describe('claim', () => {
  it('answers null for a member who has no person record', async () => {
    const member = await signIn('u-member');
    expect(await member.claims.mine()).toBeNull();
  });

  it('answers not found to a confirmation or a step without a record', async () => {
    const member = await signIn('u-member');
    await expect(
      idempotent(() => member.claims.confirm({ firstName: 'Test' })),
    ).rejects.toBeInstanceOf(NotFoundError);
    await expect(member.claims.setStep('confirm')).rejects.toBeInstanceOf(NotFoundError);
  });
});

describe('enrichment', () => {
  it('submits, reads back and skips', async () => {
    const member = await signIn('u-member');
    await member.claims.submitEnrichment({
      interestsText: 'Fictional interests used by the integration test of the adapters.',
      studyWorkField: null,
      skillsToDevelop: null,
      preferredEventType: null,
      socialMedia: [],
    });
    const mine = await member.claims.enrichment();
    expect(mine?.completedAt).not.toBeNull();
    await member.claims.skipEnrichment();
    const after = await member.claims.enrichment();
    expect(after).not.toBeUndefined();
  });
});
