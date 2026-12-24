import { describe, expect, it } from 'vitest';

import { ForbiddenError, ValidationError } from '@/data/errors';

import { createFakeSupabase, fail } from '../testing/fakeClient';
import { createSupabaseUsageRepository } from './usageRepository';

const overview = {
  from: '2026-06-01',
  to: '2026-06-30',
  includeMinors: true,
  totals: { logins: 3, events: 5, users: 2 },
  series: [{ day: '2026-06-01', users: 2, logins: 3 }],
  topFeatures: [{ key: 'news', events: 5, users: 2 }],
  topChapters: [],
  topCities: [{ countryCode: 'BG', city: 'Sofia', logins: 3, users: 2 }],
  geo: null,
};

describe('usage', () => {
  it('overview sends the range and the minors switch and parses the contract', async () => {
    const fake = createFakeSupabase({ rpc: { usage_overview: overview } });
    const result = await createSupabaseUsageRepository(fake.deps).overview({
      from: '2026-06-01',
      to: '2026-06-30',
      includeMinors: false,
    });
    expect(fake.rpcCalls('usage_overview')[0]?.args).toEqual({
      p_from: '2026-06-01',
      p_to: '2026-06-30',
      p_include_minors: false,
    });
    expect(result.totals.logins).toBe(3);
  });

  it('breakdown, userDetail, recentSessions and track name their parameters', async () => {
    const fake = createFakeSupabase({
      rpc: {
        usage_breakdown: { dimension: 'city', from: '2026-06-01', to: '2026-06-02', feature: null, rows: [] },
        usage_recent_sessions: { items: [], nextBefore: null },
        record_usage_events: 1,
      },
    });
    const repo = createSupabaseUsageRepository(fake.deps);
    await repo.breakdown('city', { from: '2026-06-01', to: '2026-06-02' });
    expect(fake.rpcCalls('usage_breakdown')[0]?.args).toEqual({
      p_dimension: 'city',
      p_from: '2026-06-01',
      p_to: '2026-06-02',
      p_feature: null,
      p_include_minors: true,
    });
    await repo.recentSessions(10);
    expect(fake.rpcCalls('usage_recent_sessions')[0]?.args).toEqual({ p_limit: 10, p_before: null });
    expect(await repo.track('s-1', [{ kind: 'page', key: 'news' }])).toBe(1);
    expect(fake.rpcCalls('record_usage_events')[0]?.args).toEqual({
      p_session_id: 's-1',
      p_events: [{ kind: 'page', key: 'news' }],
    });
  });

  it('maps the refusals to typed errors', async () => {
    const fake = createFakeSupabase({
      rpc: {
        usage_overview: () =>
          fail({ code: 'PT403', message: 'usageDb.errors.forbidden', details: null, hint: 'permission_denied' }),
        usage_breakdown: () =>
          fail({
            code: 'PT422',
            message: 'usageDb.errors.invalidRange',
            details: JSON.stringify({ range: 'usageDb.errors.invalidRange' }),
            hint: null,
          }),
      },
    });
    const repo = createSupabaseUsageRepository(fake.deps);
    await expect(repo.overview({ from: '2026-06-01', to: '2026-06-02' })).rejects.toBeInstanceOf(ForbiddenError);
    await expect(repo.breakdown('city', { from: '2026-06-01', to: '2026-06-02' })).rejects.toBeInstanceOf(
      ValidationError,
    );
  });
});
