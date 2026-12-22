import { describe, expect, it } from 'vitest';

import { verificationDecisionSchema, verificationListSchema } from '@db/contracts/accounts';

import { ForbiddenError } from '@/data/errors';
import { idempotent } from '@/data/requestId';

import { createFakeSupabase, fail } from '../testing/fakeClient';
import { contractFixture, NOW_ISO, uuid } from '../testing/fixtures';
import { createSupabaseVerificationRepository } from './verificationRepository';

/** Any request id (a fresh UUID per user action). */
const ANY_ID = expect.any(String) as string;

const person = { id: uuid(30), displayName: { en: 'Child', bg: 'Дете' }, avatarUrl: null };

function request(child: Record<string, unknown> | null) {
  return {
    userId: uuid(20),
    displayName: { en: 'Parent', bg: 'Родител' },
    memberType: 'parent',
    chapterId: uuid(100),
    email: null,
    phone: '+359000111222',
    birthDate: null,
    consents: [{ kind: 'privacy', version: '1', acceptedAt: NOW_ISO }],
    claimedDemId: null,
    childDemId: 'DEM-9',
    submittedAt: NOW_ISO,
    emailVerifiedAt: null,
    phoneVerifiedAt: NOW_ISO,
    invitedBy: null,
    checks: { age: 40, ageProblem: null, demIdHolder: null, child },
  };
}

describe('verification', () => {
  it('lists the queue and maps the child check to the app type', async () => {
    const rows = contractFixture(verificationListSchema, [
      request({ found: true, inVerifierScope: true, personRef: person, chapterId: uuid(100) }),
      request({ found: true, inVerifierScope: false }),
      request({ found: false, inVerifierScope: false }),
      request(null),
    ]);
    const fake = createFakeSupabase({ rpc: { verification_list: rows } });
    const items = await createSupabaseVerificationRepository(fake.deps).list();
    expect(items[0]?.checks.child).toMatchObject({ id: person.id, chapterId: uuid(100) });
    expect(items.slice(1).map((i) => i.checks.child)).toEqual([null, null, null]);
    expect(fake.rpcCalls('verification_list')[0]?.args).toEqual({});
  });

  it('decides with the request id and returns the person', async () => {
    const result = contractFixture(verificationDecisionSchema, {
      userId: uuid(20),
      decision: 'reject',
      displayName: { en: 'Parent', bg: 'Родител' },
    });
    const fake = createFakeSupabase({ rpc: { verification_decide: result } });
    const decided = await idempotent(() =>
      createSupabaseVerificationRepository(fake.deps).decide({
        userId: uuid(20),
        decision: 'reject',
        reason: 'Not a parent',
      }),
    );
    expect(decided).toEqual(result);
    expect(fake.rpcCalls('verification_decide')[0]?.args).toMatchObject({
      p_user_id: uuid(20),
      p_decision: 'reject',
      p_reason: 'Not a parent',
      p_request_id: ANY_ID,
    });
  });

  it('refuses an officer without account.verify with PT403', async () => {
    const fake = createFakeSupabase({
      rpc: {
        verification_list: fail({
          code: 'PT403',
          message: 'dbCore.errors.forbidden',
          details: null,
          hint: 'permission_denied',
        }),
      },
    });
    await expect(createSupabaseVerificationRepository(fake.deps).list()).rejects.toBeInstanceOf(
      ForbiddenError,
    );
  });
});
