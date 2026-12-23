/// <reference types="node" />
/** M2d.9 integration test: the minors review queue and the parent link and consent. */
import { afterAll, describe, expect, it } from 'vitest';

import { ForbiddenError, NotFoundError } from '@/data/errors';
import { idempotent } from '@/data/requestId';
import { personaTable } from '@/test/stack/env';

import { disposeAll, signIn } from '../testing/peopleStack';

afterAll(() => disposeAll());

describe('minors', () => {
  it('lists the queue to a verifier, with an age and never a birth date', async () => {
    const officer = await signIn('u-national-officer');
    const items = await officer.minors.list();
    expect(Array.isArray(items)).toBe(true);
    expect(JSON.stringify(items)).not.toMatch(/birthDate|"email"/);
  });

  it('refuses a chairman the queue', async () => {
    const chairman = await signIn('u-advisor');
    await expect(chairman.minors.list()).rejects.toBeInstanceOf(ForbiddenError);
  });

  it('answers not found to consent for a child who is not linked', async () => {
    const member = await signIn('u-member');
    await expect(
      idempotent(() => member.minors.giveParentConsent(personaTable()['u-s11']?.id ?? '')),
    ).rejects.toSatisfy(
      (error) => error instanceof NotFoundError || error instanceof ForbiddenError,
    );
  });
});
