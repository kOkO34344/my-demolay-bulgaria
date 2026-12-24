import { ConflictError, ForbiddenError, NotFoundError, ValidationError } from '@/data/errors';
import type { UsageRepository } from '@/data/repositories';
import { appendAudit, db, mockCall, requireSubject } from '@/data/store';
import {
  USAGE_DIMENSIONS,
  USAGE_MAX_RANGE_DAYS,
  USAGE_RECENT_MAX,
  type Permission,
  type Subject,
  type UsageRange,
} from '@/domain';
import { can } from '@/auth/policy';
import { clock } from '@/lib/clock';
import { createId } from '@/lib/ids';

import { chapterName, personRef } from '../helpers';
import { buildBreakdown, buildOverview, rangeBounds, sessionView } from '../services/usage';

/**
 * Usage analytics — emulated usage RPCs of migrations 20260101960030 to 960060 (M2g.1, M2g.4). The
 * same gate, range limit, row cap and audit rows as SQL; no suppression (a group of one shows its
 * real count); the full IP address of every person, minors included, in the per-person views only.
 */

const DEMO_GEO = { source: 'DB-IP City Lite (fictional demo data)', version: '2026-12' };

function gate(subject: Subject, permission: Permission): void {
  if (!can(subject, permission)) throw new ForbiddenError('permission_denied', permission);
}

function checkRange(range: Pick<UsageRange, 'from' | 'to'>): void {
  const ok = /^\d{4}-\d{2}-\d{2}$/;
  if (!range || !ok.test(range.from) || !ok.test(range.to) || range.from > range.to) {
    throw new ValidationError({ range: 'usageDb.errors.invalidRange' });
  }
  const days = (Date.parse(`${range.to}T00:00:00Z`) - Date.parse(`${range.from}T00:00:00Z`)) / 86_400_000;
  if (days > USAGE_MAX_RANGE_DAYS) throw new ValidationError({ range: 'usageDb.errors.invalidRange' });
}

const rows = () => ({ sessions: db.list('usageSessions'), events: db.list('usageEvents') });

export function createMockUsageRepository(): UsageRepository {
  return {
    overview: (range) =>
      mockCall(() => {
        const subject = requireSubject();
        gate(subject, 'analytics.read');
        checkRange(range);
        const { sessions, events } = rows();
        return {
          ...buildOverview(sessions, events, range.from, range.to, range.includeMinors ?? true, chapterName),
          geo: { ...DEMO_GEO, loadedAt: clock.nowIso() },
        };
      }),

    breakdown: (dimension, range, feature) =>
      mockCall(() => {
        const subject = requireSubject();
        gate(subject, 'analytics.read');
        if (!(USAGE_DIMENSIONS as readonly string[]).includes(dimension)) {
          throw new ValidationError({ dimension: 'usageDb.errors.invalidDimension' });
        }
        checkRange(range);
        const { sessions, events } = rows();
        return buildBreakdown(
          sessions,
          events,
          dimension,
          range.from,
          range.to,
          feature ?? null,
          range.includeMinors ?? true,
          chapterName,
        );
      }),

    userDetail: (userId, range) =>
      mockCall(() => {
        const subject = requireSubject();
        gate(subject, 'analytics.user.read');
        checkRange(range);
        const member = db.get('members', userId);
        if (!member) throw new NotFoundError('member', userId);
        const { lo, hi } = rangeBounds(range.from, range.to);
        const inRange = (iso: string) => Date.parse(iso) >= lo && Date.parse(iso) < hi;
        const own = db.list('usageSessions').filter((s) => s.userId === userId);
        const features = new Map<string, number>();
        for (const e of db.list('usageEvents')) {
          if (e.userId === userId && inRange(e.occurredAt)) {
            features.set(e.featureKey, (features.get(e.featureKey) ?? 0) + 1);
          }
        }
        const lastSeen = own.map((s) => s.lastSeenAt).sort().at(-1) ?? null;
        const result = {
          member: personRef(userId),
          chapterId: member.chapterId,
          from: range.from,
          to: range.to,
          sessions: own
            .filter((s) => inRange(s.startedAt))
            .sort((a, b) => b.startedAt.localeCompare(a.startedAt))
            .slice(0, 200)
            .map(sessionView),
          features: [...features]
            .map(([key, events]) => ({ key, events }))
            .sort((a, b) => b.events - a.events || a.key.localeCompare(b.key)),
          lastSeenAt: lastSeen,
        };
        appendAudit(subject, {
          action: 'usage.user_viewed',
          entityType: 'member',
          entityId: userId,
          chapterId: member.chapterId,
          summary: { kind: 'key', key: 'messages.audit.usageUserViewed', params: {} },
          metadata: { scope: 'user', from: range.from, to: range.to },
        });
        return result;
      }),

    recentSessions: (limit, before) =>
      mockCall(() => {
        const subject = requireSubject();
        gate(subject, 'analytics.user.read');
        const cap = Math.min(Math.max(limit ?? 50, 1), USAGE_RECENT_MAX);
        const items = db
          .list('usageSessions')
          .filter((s) => !before || s.startedAt < before)
          .sort((a, b) => b.startedAt.localeCompare(a.startedAt) || a.id.localeCompare(b.id))
          .slice(0, cap)
          .map((s) => ({ ...sessionView(s), member: personRef(s.userId) }));
        appendAudit(subject, {
          action: 'usage.user_viewed',
          entityType: 'member',
          entityId: '',
          chapterId: null,
          summary: { kind: 'key', key: 'messages.audit.usageRecentViewed', params: {} },
          metadata: { scope: 'recent', count: items.length },
        });
        return {
          items,
          nextBefore: items.length === cap ? (items.at(-1)?.startedAt ?? null) : null,
        };
      }),

    startSession: () =>
      mockCall(() => {
        const subject = requireSubject();
        const member = db.get('members', subject.userId);
        const now = clock.nowIso();
        const hourAgo = Date.parse(now) - 3_600_000;
        const recent = db
          .list('usageSessions')
          .filter((s) => s.userId === subject.userId && Date.parse(s.startedAt) > hourAgo);
        if (recent.length >= 10) throw new ConflictError('usageDb.errors.rateLimited');
        const birth = member?.private.birthDate ?? null;
        const adultFrom = birth
          ? Date.UTC(Number(birth.slice(0, 4)) + 18, Number(birth.slice(5, 7)) - 1, Number(birth.slice(8, 10)))
          : Infinity;
        // The demo has no server: no address, no city (the edge function reads both in production).
        const row = db.upsert('usageSessions', {
          id: createId('usage-s'),
          userId: subject.userId,
          chapterId: member?.chapterId ?? null,
          memberType: member?.memberType ?? null,
          isMinor: Date.parse(now) < adultFrom,
          startedAt: now,
          lastSeenAt: now,
          ip: null,
          countryCode: null,
          region: null,
          city: null,
          lat: null,
          lon: null,
          uaFamily: null,
          deviceClass: 'other',
        });
        return { sessionId: row.id };
      }),

    track: (sessionId, events) =>
      mockCall(() => {
        const subject = requireSubject();
        const session = db.get('usageSessions', sessionId);
        const now = clock.nowIso();
        if (
          !session ||
          session.userId !== subject.userId ||
          Date.parse(session.startedAt) <= Date.parse(now) - 86_400_000
        ) {
          throw new ForbiddenError('permission_denied');
        }
        if (events.length > 20) throw new ConflictError('usageDb.errors.rateLimited');
        let stored = 0;
        for (const event of events) {
          if (!['page', 'feature'].includes(event.kind) || !/^[a-zA-Z][a-zA-Z0-9]{1,39}$/.test(event.key)) {
            continue;
          }
          db.upsert('usageEvents', {
            id: createId('usage-e'),
            sessionId,
            userId: subject.userId,
            chapterId: session.chapterId,
            isMinor: session.isMinor,
            occurredAt: now,
            kind: event.kind,
            featureKey: event.key,
          });
          stored += 1;
        }
        db.upsert('usageSessions', { ...session, lastSeenAt: now });
        return stored;
      }),
  };
}
