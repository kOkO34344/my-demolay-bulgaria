import { afterEach, describe, expect, it, vi } from 'vitest';

import {
  minorReviewDecisionSchema,
  minorReviewListSchema,
  parentConsentSchema,
  parentLinkSchema,
} from '@db/contracts/people';

import { ConflictError, ForbiddenError, NotFoundError } from '@/data/errors';
import { idempotent } from '@/data/requestId';

import { createFakeSupabase, fail } from '../testing/fakeClient';
import { CHAPTER_ID, contractFixture, uuid } from '../testing/fixtures';
import { createSupabaseMinorRepository } from './minorRepository';

afterEach(() => vi.restoreAllMocks());

const text = (en: string, bg: string = en) => ({ en, bg });

function row(overrides: Record<string, unknown> = {}) {
  return {
    childId: uuid(50),
    parentId: uuid(51),
    child: {
      displayName: text('Tervel', 'Тервел'),
      chapterId: CHAPTER_ID,
      age: 13,
      memberType: 'active',
    },
    parent: { displayName: text('Mara', 'Мара'), chapterId: CHAPTER_ID, age: 41, status: 'active' },
    parentAccountExists: true,
    underParentConsentAge: true,
    parentConsentExists: false,
    parentEmailDomain: 'example.org',
    status: 'waiting_consent',
    note: null,
    ...overrides,
  };
}
const LIST = contractFixture(minorReviewListSchema, [
  row(),
  row({
    childId: uuid(60),
    parentId: null,
    parent: null,
    parentAccountExists: false,
    parentEmailDomain: '',
    status: 'waiting_parent',
  }),
]);

describe('minor review list', () => {
  it('maps ages, the parent and the email domain only', async () => {
    const fake = createFakeSupabase({ rpc: { minor_review_list: LIST } });
    const items = await createSupabaseMinorRepository(fake.deps).list();
    expect(fake.rpcCalls('minor_review_list')[0]?.args).toEqual({});
    expect(items[0]).toMatchObject({
      childId: uuid(50),
      childAge: 13,
      parentName: text('Mara', 'Мара'),
      parentConsentGiven: false,
      parentEmailDomain: 'example.org',
      status: 'waiting_consent',
    });
    expect(items[1]).toMatchObject({ parentId: null, parentName: null, parentEmailDomain: null });
    expect(JSON.stringify(items)).not.toMatch(/@|birth/i);
  });

  it('keeps the server order for equal statuses (a constant submission time)', async () => {
    const fake = createFakeSupabase({ rpc: { minor_review_list: LIST } });
    const items = await createSupabaseMinorRepository(fake.deps).list();
    expect(new Set(items.map((item) => item.submittedAt)).size).toBe(1);
    expect(typeof items[0]?.submittedAt).toBe('string');
  });

  it('refuses a caller without account.verify', async () => {
    const fake = createFakeSupabase({
      rpc: {
        minor_review_list: () =>
          fail({
            code: 'PT403',
            message: 'dbCore.errors.forbidden',
            details: null,
            hint: 'permission_denied',
          }),
      },
    });
    await expect(createSupabaseMinorRepository(fake.deps).list()).rejects.toBeInstanceOf(
      ForbiddenError,
    );
  });
});

describe('minor decide', () => {
  const decision = (d: 'approve' | 'reject') =>
    contractFixture(minorReviewDecisionSchema, {
      childId: uuid(50),
      parentId: uuid(51),
      decision: d,
    });

  it('approves with the request id the action started with, kept across the list read', async () => {
    const fake = createFakeSupabase({
      rpc: { minor_review_list: LIST, minor_review_decide: decision('approve') },
    });
    const result = await idempotent(() =>
      createSupabaseMinorRepository(fake.deps).decide({ childId: uuid(50), decision: 'approve' }),
    );
    const call = fake.rpcCalls('minor_review_decide')[0];
    expect(call?.args).toMatchObject({ p_child_id: uuid(50), p_decision: 'approve', p_reason: '' });
    expect(typeof call?.args.p_request_id).toBe('string');
    expect(result).toMatchObject({ childId: uuid(50), status: 'approved', parentId: uuid(51) });
  });

  it('rejects with a trimmed reason', async () => {
    const fake = createFakeSupabase({
      rpc: { minor_review_list: LIST, minor_review_decide: decision('reject') },
    });
    const result = await idempotent(() =>
      createSupabaseMinorRepository(fake.deps).decide({
        childId: uuid(50),
        decision: 'reject',
        reason: '  not a member  ',
      }),
    );
    expect(fake.rpcCalls('minor_review_decide')[0]?.args.p_reason).toBe('not a member');
    expect(result.status).toBe('rejected');
  });

  it('lets SQL refuse a verifier who lacks the second chapter', async () => {
    const fake = createFakeSupabase({
      rpc: {
        minor_review_list: [],
        minor_review_decide: () =>
          fail({
            code: 'PT403',
            message: 'dbCore.errors.forbidden',
            details: null,
            hint: 'permission_denied',
          }),
      },
    });
    await expect(
      idempotent(() =>
        createSupabaseMinorRepository(fake.deps).decide({ childId: uuid(50), decision: 'approve' }),
      ),
    ).rejects.toBeInstanceOf(ForbiddenError);
  });

  it('answers not found for a malformed id without calling SQL', async () => {
    const fake = createFakeSupabase();
    await expect(
      idempotent(() =>
        createSupabaseMinorRepository(fake.deps).decide({ childId: 'x', decision: 'approve' }),
      ),
    ).rejects.toBeInstanceOf(NotFoundError);
    expect(fake.rpcCalls()).toHaveLength(0);
  });
});

describe('parent link and consent', () => {
  it('links an existing parent to a second child, audited', async () => {
    const fake = createFakeSupabase({
      rpc: {
        parent_link_add: contractFixture(parentLinkSchema, {
          parentId: uuid(51),
          childId: uuid(60),
          linked: false,
        }),
      },
    });
    await idempotent(() => createSupabaseMinorRepository(fake.deps).linkParent(uuid(51), uuid(60)));
    const call = fake.rpcCalls('parent_link_add')[0];
    expect(call?.args).toMatchObject({ p_parent_id: uuid(51), p_child_id: uuid(60) });
    expect(typeof call?.args.p_request_id).toBe('string');
  });

  it('gives the consent for a child, audited, and refuses a child of 14 or more', async () => {
    const ok = createFakeSupabase({
      rpc: {
        parent_consent_give: contractFixture(parentConsentSchema, {
          childId: uuid(50),
          given: true,
        }),
      },
    });
    await idempotent(() => createSupabaseMinorRepository(ok.deps).giveParentConsent(uuid(50)));
    expect(typeof ok.rpcCalls('parent_consent_give')[0]?.args.p_request_id).toBe('string');
    const old = createFakeSupabase({
      rpc: {
        parent_consent_give: () =>
          fail({
            code: 'PT409',
            message: 'peopleDb.errors.childGivesOwnConsent',
            details: null,
            hint: null,
          }),
      },
    });
    await expect(
      idempotent(() => createSupabaseMinorRepository(old.deps).giveParentConsent(uuid(50))),
    ).rejects.toBeInstanceOf(ConflictError);
  });
});
