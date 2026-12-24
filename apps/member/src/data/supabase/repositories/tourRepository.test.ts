import { afterEach, describe, expect, it, vi } from 'vitest';

import { ValidationError } from '@/data/errors';

import { createFakeSupabase, fail } from '../testing/fakeClient';
import { createSupabaseTourRepository } from './tourRepository';

afterEach(() => vi.restoreAllMocks());

describe('tours', () => {
  it('seen reads the keys through tours_seen_mine', async () => {
    const fake = createFakeSupabase({ rpc: { tours_seen_mine: ['member', 'sysadmin'] } });
    await expect(createSupabaseTourRepository(fake.deps).seen()).resolves.toEqual([
      'member',
      'sysadmin',
    ]);
    expect(fake.rpcCalls('tours_seen_mine')).toHaveLength(1);
  });

  it('markSeen sends the keys and returns everything seen', async () => {
    const fake = createFakeSupabase({ rpc: { tours_mark_seen: ['install', 'member'] } });
    const result = await createSupabaseTourRepository(fake.deps).markSeen(['member', 'install']);
    expect(fake.rpcCalls('tours_mark_seen')[0]?.args).toEqual({ p_keys: ['member', 'install'] });
    expect(result).toEqual(['install', 'member']);
  });

  it('reset calls tours_reset_mine and returns nothing', async () => {
    const fake = createFakeSupabase({ rpc: { tours_reset_mine: null } });
    await expect(createSupabaseTourRepository(fake.deps).reset()).resolves.toBeUndefined();
    expect(fake.rpcCalls('tours_reset_mine')).toHaveLength(1);
  });

  it('maps a refused key to a validation error', async () => {
    const fake = createFakeSupabase({
      rpc: {
        tours_mark_seen: () =>
          fail({
            code: 'PT422',
            message: 'toursDb.errors.unknownKey',
            details: JSON.stringify({ field: { keys: 'toursDb.errors.unknownKey' } }),
            hint: null,
          }),
      },
    });
    await expect(
      createSupabaseTourRepository(fake.deps).markSeen(['member']),
    ).rejects.toBeInstanceOf(ValidationError);
  });
});
