import { afterEach, describe, expect, it, vi } from 'vitest';

import { verificationDecisionSchema, verificationListSchema } from '@db/contracts/accounts';

import { ForbiddenError, NotFoundError } from '@/data/errors';
import { idempotent } from '@/data/requestId';

import { createFakeSupabase, fail } from '../testing/fakeClient';
import { CHAPTER_ID, NOW_ISO, contractFixture, uuid } from '../testing/fixtures';
import { createSupabaseVerificationRepository } from './verificationRepository';

afterEach(() => vi.restoreAllMocks());

const text = (en: string, bg: string = en) => ({ en, bg });

function row(overrides: Record<string, unknown> = {}) {
  return {
    userId: uuid(700),
    displayName: text('Lyubomir', 'Любомир'),
    memberType: 'active',
    chapterId: CHAPTER_ID,
    email: 'lyubomir@example.org',
    phone: '+359888000111',
    birthDate: '2012-03-04',
    consents: [{ kind: 'privacy', version: '2026-09', acceptedAt: NOW_ISO }],
    claimedDemId: 'DEM-BG-1',
    childDemId: null,
    submittedAt: NOW_ISO,
    emailVerifiedAt: NOW_ISO,
    phoneVerifiedAt: NOW_ISO,
    invitedBy: null,
    checks: { age: 14, ageProblem: null, demIdHolder: null, child: null },
    ...overrides,
  };
}

describe('verification list', () => {
  it('maps the rows, keeps nullable contact fields and the child check', async () => {
    const parent = row({
      userId: uuid(701),
      memberType: 'parent',
      email: null,
      phone: null,
      birthDate: null,
      emailVerifiedAt: null,
      checks: {
        age: 45,
        ageProblem: null,
        demIdHolder: null,
        child: { found: true, inVerifierScope: false },
      },
    });
    const fake = createFakeSupabase({
      rpc: { verification_list: contractFixture(verificationListSchema, [row(), parent]) },
    });
    const rows = await createSupabaseVerificationRepository(fake.deps).list();
    expect(rows).toHaveLength(2);
    expect(rows[1]).toMatchObject({
      email: null,
      phone: null,
      birthDate: null,
      checks: { child: { found: true, inVerifierScope: false } },
    });
    expect(rows[1]?.checks.child).not.toHaveProperty('personRef');
    expect(fake.rpcCalls('verification_list')[0]?.args).toEqual({});
  });

  it('signs the avatar of the inviter and of the child inside the scope', async () => {
    const person = (n: number, avatar: string | null) => ({
      id: uuid(n),
      displayName: text(`P${n}`),
      avatarUrl: avatar,
    });
    const fake = createFakeSupabase({
      rpc: {
        verification_list: contractFixture(verificationListSchema, [
          row({
            memberType: 'parent',
            invitedBy: person(3, `${uuid(3)}/a.png`),
            checks: {
              age: 45,
              ageProblem: null,
              demIdHolder: null,
              child: {
                found: true,
                inVerifierScope: true,
                personRef: person(4, `${uuid(4)}/b.png`),
                chapterId: CHAPTER_ID,
              },
            },
          }),
        ]),
      },
    });
    const [item] = await createSupabaseVerificationRepository(fake.deps).list();
    expect(item?.invitedBy?.avatarUrl).toMatch(/^https?:/);
    expect(item?.checks.child?.personRef?.avatarUrl).toMatch(/^https?:/);
  });

  it('is refused for a chapter role without account.verify', async () => {
    const fake = createFakeSupabase({
      rpc: {
        verification_list: () =>
          fail({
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

describe('verification decide', () => {
  const result = contractFixture(verificationDecisionSchema, {
    userId: uuid(700),
    decision: 'reject',
    displayName: text('Lyubomir', 'Любомир'),
  });

  it('sends the decision with a reason and the request id', async () => {
    const fake = createFakeSupabase({ rpc: { verification_decide: result } });
    const done = await idempotent(() =>
      createSupabaseVerificationRepository(fake.deps).decide({
        userId: uuid(700),
        decision: 'reject',
        reason: '  Not on the list  ',
      }),
    );
    const call = fake.rpcCalls('verification_decide')[0];
    expect(Object.keys(call?.args ?? {})).toEqual([
      'p_user_id',
      'p_decision',
      'p_reason',
      'p_request_id',
    ]);
    expect(call?.args).toMatchObject({
      p_user_id: uuid(700),
      p_decision: 'reject',
      p_reason: 'Not on the list',
    });
    expect(done).toEqual(result);
  });

  it('sends no reason when approving', async () => {
    const fake = createFakeSupabase({
      rpc: { verification_decide: { ...result, decision: 'approve' } },
    });
    await createSupabaseVerificationRepository(fake.deps).decide({
      userId: uuid(700),
      decision: 'approve',
      reason: 'ignored',
    });
    expect(fake.rpcCalls('verification_decide')[0]?.args.p_reason).toBe('');
  });

  it('maps a missing applicant and a malformed id to not found', async () => {
    const fake = createFakeSupabase({
      rpc: {
        verification_decide: () =>
          fail({ code: 'PT404', message: 'dbCore.errors.notFound', details: null, hint: null }),
      },
    });
    const repo = createSupabaseVerificationRepository(fake.deps);
    await expect(
      repo.decide({ userId: uuid(1), decision: 'approve', reason: '' }),
    ).rejects.toBeInstanceOf(NotFoundError);
    await expect(
      repo.decide({ userId: 'u-1', decision: 'approve', reason: '' }),
    ).rejects.toBeInstanceOf(NotFoundError);
  });
});
