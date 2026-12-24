import { describe, expect, it } from 'vitest';

import { NATIONAL_SCOPE } from '@/auth/scope';
import { ConflictError, ForbiddenError, NotFoundError, ValidationError } from '@/data/errors';
import { db } from '@/data/store';
import { toSofiaDateKey } from '@/i18n/format';
import { clock } from '@/lib/clock';

import { auditEntries, signInAs, signInAsCustom } from '../testing';
import { usageCells } from '../services/usage';
import { createMockUsageRepository } from './usageRepository';

const usage = createMockUsageRepository();
const DOC_RANGES = /^(192\.0\.2|198\.51\.100|203\.0\.113)\.\d{1,3}$/;

function lastDays(n: number) {
  const to = toSofiaDateKey(clock.now());
  const from = toSofiaDateKey(new Date(clock.now().getTime() - (n - 1) * 86_400_000));
  return { from, to };
}

const admins = [
  ['the Executive Officer', 'exec_director'],
  ['the National Representative', 'nat_rep'],
  ['the National Secretary', 'nat_sec'],
] as const;

describe('mock usage repository', () => {
  it('lets the system administrator and the three admins read the aggregates', async () => {
    signInAs('sysadmin');
    const overview = await usage.overview(lastDays(30));
    expect(overview.totals.logins).toBeGreaterThan(0);
    for (const [, role] of admins) {
      signInAsCustom({ roles: [{ role, scope: NATIONAL_SCOPE }] });
      await expect(usage.overview(lastDays(30))).resolves.toMatchObject({ totals: expect.any(Object) });
      await expect(usage.recentSessions(5)).resolves.toMatchObject({ items: expect.any(Array) });
    }
  });

  it.each(['active_member', 'parent', 'chapter_chairman', 'chapter_treasurer', 'national_coordinator'] as const)(
    'refuses %s with permission_denied',
    async (persona) => {
      signInAs(persona);
      await expect(usage.overview(lastDays(7))).rejects.toBeInstanceOf(ForbiddenError);
      await expect(usage.breakdown('city', lastDays(7))).rejects.toBeInstanceOf(ForbiddenError);
      await expect(usage.recentSessions()).rejects.toBeInstanceOf(ForbiddenError);
    },
  );

  it('keeps the per-person views to analytics.user.read', async () => {
    signInAsCustom({
      roles: [],
      specialAssignments: [
        {
          id: 'x',
          userId: 'x',
          permission: 'analytics.read',
          scope: NATIONAL_SCOPE,
          grantedBy: 'u-admin',
          grantedAt: clock.nowIso(),
          startsAt: clock.nowIso(),
          endsAt: new Date(clock.now().getTime() + 86_400_000).toISOString(),
          reason: 'Usage totals for the board report',
          revokedAt: null,
          revokedBy: null,
        } as never,
      ],
    });
    await expect(usage.overview(lastDays(7))).resolves.toBeTruthy();
    await expect(usage.userDetail('u-member', lastDays(7))).rejects.toBeInstanceOf(ForbiddenError);
    await expect(usage.recentSessions()).rejects.toBeInstanceOf(ForbiddenError);
  });

  it('refuses a range over 400 days and an unknown dimension', async () => {
    signInAs('sysadmin');
    await expect(usage.overview({ from: '2025-01-01', to: '2026-12-01' })).rejects.toBeInstanceOf(ValidationError);
    await expect(usage.overview({ from: '2026-02-01', to: '2026-01-01' })).rejects.toBeInstanceOf(ValidationError);
    await expect(usage.breakdown('ip' as never, lastDays(7))).rejects.toBeInstanceOf(ValidationError);
  });

  it('computes the totals from the raw seed rows, with no IP or user id in the aggregates', async () => {
    signInAs('sysadmin');
    const range = lastDays(30);
    const overview = await usage.overview(range);
    const cells = usageCells(db.list('usageSessions'), db.list('usageEvents'), range.from, range.to, true);
    expect(overview.totals.logins).toBe(cells.filter((c) => c.kind === 'login').reduce((n, c) => n + c.events, 0));
    expect(overview.series).toHaveLength(30);
    expect(overview.series.reduce((n, d) => n + d.logins, 0)).toBe(overview.totals.logins);
    const text = JSON.stringify([overview, await usage.breakdown('city', range), await usage.breakdown('feature', range)]);
    expect(text).not.toMatch(/192\.0\.2\.|198\.51\.100\.|203\.0\.113\./);
    expect(text).not.toMatch(/u-member|u-admin|usage-s-/);
  });

  it('shows a group of one with its real count and lets the minors switch drop minors', async () => {
    signInAs('sysadmin');
    const range = lastDays(90);
    const cities = await usage.breakdown('city', range);
    expect(cities.rows.some((r) => r.users >= 1)).toBe(true);
    const all = await usage.overview(range);
    const adults = await usage.overview({ ...range, includeMinors: false });
    expect(adults.totals.logins).toBeLessThan(all.totals.logins);
    const minorSessions = db.list('usageSessions').filter((s) => s.isMinor);
    expect(minorSessions.length).toBeGreaterThan(0);
  });

  it('stores and shows the full address of every person, minors included, and audits each read once', async () => {
    signInAs('sysadmin');
    const minor = db.list('usageSessions').find((s) => s.isMinor);
    expect(minor?.ip).toMatch(DOC_RANGES);
    const before = auditEntries('usage.user_viewed').length;
    const detail = await usage.userDetail(minor!.userId, lastDays(90));
    expect(detail.sessions.some((s) => s.ip === minor!.ip)).toBe(true);
    const recent = await usage.recentSessions(500);
    expect(recent.items).toHaveLength(100);
    const entries = auditEntries('usage.user_viewed');
    expect(entries).toHaveLength(before + 2);
    expect(entries.find((e) => e.entityId === minor!.userId)?.metadata).toEqual({
      scope: 'user',
      from: lastDays(90).from,
      to: lastDays(90).to,
    });
    expect(JSON.stringify(entries)).not.toMatch(/192\.0\.2\.|198\.51\.100\.|203\.0\.113\./);
    await expect(usage.userDetail('nobody', lastDays(7))).rejects.toBeInstanceOf(NotFoundError);
  });

  it('records a session and the known codes of the caller, and refuses another person\'s session', async () => {
    signInAs('active_member');
    const { sessionId } = await usage.startSession();
    expect(await usage.track(sessionId, [{ kind: 'page', key: 'news' }, { kind: 'page', key: 'https://x/?q=1' }])).toBe(1);
    await expect(
      usage.track(sessionId, Array.from({ length: 21 }, () => ({ kind: 'page' as const, key: 'news' }))),
    ).rejects.toBeInstanceOf(ConflictError);
    signInAs('parent');
    await expect(usage.track(sessionId, [{ kind: 'page', key: 'news' }])).rejects.toBeInstanceOf(ForbiddenError);
  });
});
