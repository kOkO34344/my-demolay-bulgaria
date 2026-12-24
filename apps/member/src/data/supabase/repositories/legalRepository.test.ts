import { afterEach, describe, expect, it, vi } from 'vitest';

import { consentStatusSchema, parentRenewResultSchema } from '@db/contracts/legal';

import { ConflictError, NotFoundError, ValidationError } from '@/data/errors';
import { idempotent } from '@/data/requestId';

import { createFakeSupabase, fail } from '../testing/fakeClient';
import { contractFixture, uuid } from '../testing/fixtures';
import { createSupabaseLegalRepository } from './legalRepository';

afterEach(() => vi.restoreAllMocks());

const status = (overrides: Record<string, unknown> = {}) =>
  contractFixture(consentStatusSchema, {
    current: { privacy: '2027-01', terms: '2027-01', photo: '2027-01' },
    accepted: { privacy: '2026-09', terms: '2026-09', photo: null },
    stale: ['privacy', 'terms'],
    photoChanged: false,
    needsParent: false,
    ...overrides,
  });

const dbError = (code: string, message: string, details: unknown = null) =>
  fail({ code, message, details, hint: null });

describe('consent_status', () => {
  it('returns the status the database computed', async () => {
    const fake = createFakeSupabase({ rpc: { consent_status: status() } });
    const result = await createSupabaseLegalRepository(fake.deps).consentStatus();
    expect(fake.rpcCalls('consent_status')[0]?.args).toEqual({});
    expect(result.stale).toEqual(['privacy', 'terms']);
    expect(result.current.terms).toBe('2027-01');
  });

  it('rejects a result that is not the contract when the check is on', () => {
    expect(() => consentStatusSchema.parse({ ...status(), stale: ['photo'] })).toThrow();
    expect(() => consentStatusSchema.parse({ ...status(), extra: 1 })).toThrow();
  });
});

describe('consent_accept_current', () => {
  it('sends the kinds, leaves the photo out when it is not chosen and ends with the request id', async () => {
    const fake = createFakeSupabase({
      rpc: {
        consent_accept_current: status({
          stale: [],
          accepted: { privacy: '2027-01', terms: '2027-01', photo: null },
        }),
      },
    });
    const result = await idempotent(() =>
      createSupabaseLegalRepository(fake.deps).acceptCurrent({ kinds: ['privacy', 'terms'] }),
    );
    const args = fake.rpcCalls('consent_accept_current')[0]?.args ?? {};
    expect(args.p_kinds).toEqual(['privacy', 'terms']);
    expect('p_photo' in args).toBe(false);
    expect(Object.keys(args).at(-1)).toBe('p_request_id');
    expect(result.stale).toEqual([]);
  });

  it('sends a declined photo choice as false', async () => {
    const fake = createFakeSupabase({ rpc: { consent_accept_current: status({ stale: [] }) } });
    await idempotent(() =>
      createSupabaseLegalRepository(fake.deps).acceptCurrent({ kinds: [], photo: false }),
    );
    expect(fake.rpcCalls('consent_accept_current')[0]?.args).toMatchObject({
      p_kinds: [],
      p_photo: false,
    });
  });

  it('maps allRequired to a validation error and parentMustAccept to a conflict', async () => {
    const required = createFakeSupabase({
      rpc: {
        consent_accept_current: () =>
          dbError(
            'PT422',
            'legalDb.errors.allRequired',
            JSON.stringify({ field: { kinds: 'legalDb.errors.allRequired' } }),
          ),
      },
    });
    const error = await idempotent(() =>
      createSupabaseLegalRepository(required.deps).acceptCurrent({ kinds: ['privacy'] }),
    ).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ValidationError);

    const child = createFakeSupabase({
      rpc: { consent_accept_current: () => dbError('PT409', 'legalDb.errors.parentMustAccept') },
    });
    const conflict = await idempotent(() =>
      createSupabaseLegalRepository(child.deps).acceptCurrent({ kinds: ['privacy', 'terms'] }),
    ).catch((e: unknown) => e);
    expect(conflict).toBeInstanceOf(ConflictError);
    expect((conflict as ConflictError).reasonKey).toBe('legalDb.errors.parentMustAccept');
  });
});

describe('parent_consent_renew', () => {
  const result = (overrides: Record<string, unknown> = {}) =>
    contractFixture(parentRenewResultSchema, {
      childId: uuid(50),
      status: status({
        stale: [],
        accepted: { privacy: '2027-01', terms: '2027-01', photo: null },
      }),
      ...overrides,
    });

  it('sends the child id, the photo only when chosen, and the request id last', async () => {
    const fake = createFakeSupabase({ rpc: { parent_consent_renew: result() } });
    const out = await idempotent(() =>
      createSupabaseLegalRepository(fake.deps).parentRenew({ childId: uuid(50) }),
    );
    const args = fake.rpcCalls('parent_consent_renew')[0]?.args ?? {};
    expect(args.p_child_id).toBe(uuid(50));
    expect('p_photo' in args).toBe(false);
    expect(Object.keys(args).at(-1)).toBe('p_request_id');
    expect(out.childId).toBe(uuid(50));
    expect(out.status.stale).toEqual([]);
  });

  it('refuses a malformed id before calling', async () => {
    const fake = createFakeSupabase();
    await expect(
      createSupabaseLegalRepository(fake.deps).parentRenew({ childId: 'not-an-id' }),
    ).rejects.toBeInstanceOf(NotFoundError);
    expect(fake.rpcCalls()).toHaveLength(0);
  });

  it('maps nothingToRenew and childGivesOwnConsent to conflicts', async () => {
    for (const key of ['legalDb.errors.nothingToRenew', 'peopleDb.errors.childGivesOwnConsent']) {
      const fake = createFakeSupabase({
        rpc: { parent_consent_renew: () => dbError('PT409', key) },
      });
      const error = await idempotent(() =>
        createSupabaseLegalRepository(fake.deps).parentRenew({ childId: uuid(50) }),
      ).catch((e: unknown) => e);
      expect((error as ConflictError).reasonKey).toBe(key);
    }
  });
});
