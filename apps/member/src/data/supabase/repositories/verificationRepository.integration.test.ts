/// <reference types="node" />
/**
 * M4a.11 integration test: the verification queue against the local full stack
 * (`npm run test:integration -- verification`). Only the holders of `account.verify` may read it;
 * `verification_list` writes an audit row on every call.
 */
import { afterAll, describe, expect, it } from 'vitest';

import { ForbiddenError } from '@/data/errors';
import { personaTable } from '@/test/stack/env';

import { closeSignIns, signInPersona } from '../testing/stackSignIn';

afterAll(() => closeSignIns());

describe('verification against the stack', () => {
  it('u-national-officer and u-admin read the queue, with the pending fixture member in it', async () => {
    const officer = (await signInPersona('u-national-officer')).repositories;
    const queue = await officer.verifications.list();
    expect(queue.map((item) => item.userId)).toContain(personaTable()['u-s11']!.id);
    for (const item of queue)
      expect(item.checks.child === null || 'chapterId' in item.checks.child).toBe(true);

    const admin = (await signInPersona('u-admin')).repositories;
    expect((await admin.verifications.list()).length).toBe(queue.length);
  });

  it('u-advisor and u-officer are refused the queue and the decision', async () => {
    for (const key of ['u-advisor', 'u-officer']) {
      const { repositories } = await signInPersona(key);
      expect(await repositories.verifications.list().catch((e: unknown) => e), key).toBeInstanceOf(
        ForbiddenError,
      );
      expect(
        await repositories.verifications
          .decide({ userId: personaTable()['u-s11']!.id, decision: 'approve', reason: '' })
          .catch((e: unknown) => e),
        key,
      ).toBeInstanceOf(ForbiddenError);
    }
  });

  it('a reject needs a reason of at least five characters', async () => {
    const admin = (await signInPersona('u-admin')).repositories;
    const error = await admin.verifications
      .decide({ userId: personaTable()['u-s11']!.id, decision: 'reject', reason: 'no' })
      .catch((e: unknown) => e);
    expect(error).toMatchObject({ code: 'validation' });
  });
});
