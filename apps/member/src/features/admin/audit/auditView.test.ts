import { describe, expect, it } from 'vitest';

import { i18n } from '@/i18n';
import { AUDIT_ACTIONS, type LocalizedMessage } from '@/domain';
import type { RouteId } from '@/lib/routes';

import {
  AUDIT_CSV_COLUMNS,
  actionGroups,
  auditActionLabel,
  auditActorRoleLabel,
  auditCsvFilename,
  auditDayEnd,
  auditDayStart,
  auditEntityLabel,
  auditGroupLabel,
  auditMetadataRows,
  auditScopeLabel,
  buildAuditCsvRows,
  entityLink,
  parseAuditQuery,
  renderAuditSummary,
  serializeAuditQuery,
  shortId,
  summaryParams,
  toAuditQuery,
  type AuditEntryLike,
} from './auditView';

const en = i18n.getFixedT('en');
const bg = i18n.getFixedT('bg');

const HOUR = 3_600_000;
const hoursBetween = (from: string, endInclusive: string) =>
  (Date.parse(endInclusive) + 1 - Date.parse(from)) / HOUR;

describe('query state', () => {
  it('round-trips through the URL and leaves defaults out', () => {
    const params = new URLSearchParams(
      'q=abc&action=post.&entityType=event&chapter=national&actor=u-1&from=2026-03-01&to=2026-03-31&page=3&entry=audit-1',
    );
    const state = parseAuditQuery(params);
    expect(state).toEqual({
      q: 'abc',
      action: 'post.',
      entityType: 'event',
      chapter: 'national',
      actor: 'u-1',
      from: '2026-03-01',
      to: '2026-03-31',
      page: 3,
      entry: 'audit-1',
    });
    expect(serializeAuditQuery(state).toString()).toBe(params.toString());
    expect(serializeAuditQuery(parseAuditQuery(new URLSearchParams())).toString()).toBe('');
  });

  it('drops unknown action groups, entity types, impossible days and bad pages', () => {
    const state = parseAuditQuery(
      new URLSearchParams('action=nonsense.&entityType=gadget&from=2026-02-31&to=soon&page=-4'),
    );
    expect(state).toMatchObject({ action: '', entityType: 'all', from: '', to: '', page: 1 });
    expect(parseAuditQuery(new URLSearchParams('action=post.created')).action).toBe('post.created');
  });

  it('builds the repository query; from after to gives no query', () => {
    const state = parseAuditQuery(
      new URLSearchParams('chapter=national&action=post.&actor=u-1&from=2026-03-01&to=2026-03-02'),
    );
    expect(toAuditQuery(state)).toMatchObject({
      chapterId: null,
      action: 'post.',
      actorId: 'u-1',
      page: 1,
      pageSize: 25,
    });
    expect(toAuditQuery(state, false)).not.toHaveProperty('page');
    expect(toAuditQuery(parseAuditQuery(new URLSearchParams('chapter=ch-2')))?.chapterId).toBe(
      'ch-2',
    );
    expect(
      toAuditQuery(parseAuditQuery(new URLSearchParams('from=2026-03-05&to=2026-03-01'))),
    ).toBeNull();
  });

  it('turns Sofia days into UTC instants, 23 and 25 hours long on the DST days', () => {
    expect(auditDayStart('2026-01-10')).toBe('2026-01-09T22:00:00.000Z');
    expect(hoursBetween(auditDayStart('2026-01-10'), auditDayEnd('2026-01-10'))).toBe(24);
    expect(hoursBetween(auditDayStart('2026-03-29'), auditDayEnd('2026-03-29'))).toBe(23);
    expect(hoursBetween(auditDayStart('2026-10-25'), auditDayEnd('2026-10-25'))).toBe(25);
  });
});

describe('labels', () => {
  it('falls back to the raw code when no label exists', () => {
    expect(auditActionLabel('post.created', en)).toBe('Created announcement');
    expect(auditActionLabel('x.y', en)).toBe('x.y');
    expect(auditEntityLabel('event', en)).toBe('Event');
    expect(auditEntityLabel('gadget', en)).toBe('gadget');
  });

  it('labels every action group in both languages', () => {
    for (const group of actionGroups()) {
      expect(auditGroupLabel(group, en)).not.toBe(group);
      expect(auditGroupLabel(group, bg)).not.toBe(group);
    }
    expect(actionGroups()).toContain('post.');
    expect(new Set(actionGroups()).size).toBe(actionGroups().length);
    for (const action of AUDIT_ACTIONS)
      expect(actionGroups()).toContain(`${action.split('.')[0]}.`);
  });

  it('renders the actor role and scope for known, system and unknown codes', () => {
    expect(auditActorRoleLabel('sysadmin', en)).toBe('System administrator');
    expect(auditActorRoleLabel('system', en)).toBe('System');
    expect(auditActorRoleLabel('system', bg)).toBe('Система');
    expect(auditActorRoleLabel('robot', en)).toBe('robot');
    expect(auditActorRoleLabel(null, en)).toBeNull();
    expect(auditScopeLabel('national', en)).toBe('National');
    expect(auditScopeLabel('system', en)).toBe('System');
    expect(auditScopeLabel('galaxy', en)).toBe('galaxy');
  });
});

describe('summary', () => {
  it('localizes object params and renders codes of role, scope, permission and status', () => {
    const summary: LocalizedMessage = {
      kind: 'key',
      key: 'messages.audit.roleAssigned',
      params: {
        name: { en: 'Ivan', bg: 'Иван' },
        role: 'ch_sc',
        scope: 'chapter',
        permission: 'post.publish',
        status: 'suspended',
        other: 'plain',
        count: 3,
      },
    };
    expect(summaryParams(summary, en, 'en')).toEqual({
      name: 'Ivan',
      role: en('roles.ch_sc.name'),
      scope: 'Chapter',
      permission: en('permissions.items.post.publish.label'),
      status: en('accountStatus.suspended'),
      other: 'plain',
      count: 3,
    });
    expect(summaryParams(summary, bg, 'bg').name).toBe('Иван');
    expect(summaryParams(summary, bg, 'bg').scope).toBe(bg('scopes.chapter.name'));
  });

  it('shows an unknown code as it is and handles text summaries', () => {
    const unknown: LocalizedMessage = {
      kind: 'key',
      key: 'messages.audit.roleAssigned',
      params: { role: 'new_role', name: 'x' },
    };
    expect(summaryParams(unknown, en, 'en').role).toBe('new_role');
    expect(renderAuditSummary({ kind: 'text', text: { en: 'Hi', bg: 'Здрасти' } }, bg, 'bg')).toBe(
      'Здрасти',
    );
  });
});

function entry(partial: Partial<AuditEntryLike> = {}): AuditEntryLike {
  return {
    id: 'audit-1',
    at: '2026-12-01T10:00:00.000Z',
    actorId: 'u-1',
    actorRole: 'sysadmin',
    action: 'role.assigned',
    entityType: 'role_assignment',
    entityId: 'abcdef0123456789',
    chapterId: null,
    scope: 'system',
    summary: { kind: 'text', text: { en: 'Done', bg: 'Готово' } },
    metadata: {},
    actor: { id: 'u-1', displayName: { en: 'Ana', bg: 'Ана' }, avatarUrl: null },
    ...partial,
  };
}

describe('metadata allowlist', () => {
  it('hides every id and every key that is not on the list', () => {
    const rows = auditMetadataRows(
      entry({
        metadata: {
          role: 'ch_sc',
          scopeLevel: 'chapter',
          approverId: 'u-9',
          assignmentId: 'ra-1',
          chapterIds: 'ch-1,ch-2',
          importId: 'imp-1',
          filename: 'people.csv',
          planHash: 'abc',
          anythingId: 'x',
          active: true,
        },
      }),
      en,
    );
    expect(rows.map((row) => row.key)).toEqual(['role', 'scopeLevel', 'active']);
    expect(rows.map((row) => row.value)).toEqual([en('roles.ch_sc.name'), 'Chapter', 'Yes']);
    expect(JSON.stringify(rows)).not.toMatch(/u-9|ra-1|ch-2|imp-1|people\.csv|abc/);
  });

  it('shows lists that SQL writes as arrays one value after another', () => {
    const rows = auditMetadataRows(
      entry({ metadata: { fields: ['phone', 'bio'], filterKeys: ['action', 'from'], count: 2 } }),
      en,
    );
    expect(rows.map((row) => `${row.key}=${row.value}`)).toEqual([
      'count=2',
      'filterKeys=action, from',
      'fields=phone, bio',
    ]);
    const roles = auditMetadataRows(entry({ metadata: { role: ['ch_sc', 'not-a-role'] } }), en);
    expect(roles[0]?.value).toBe(`${en('roles.ch_sc.name')}, not-a-role`);
  });

  it('shows the helpdesk and attendance metadata with labels and no ticket text', () => {
    const ticket = auditMetadataRows(
      entry({ action: 'helpdesk.ticket_viewed', metadata: { category: 'account' } }),
      en,
    );
    expect(ticket).toEqual([{ key: 'category', label: 'Category', value: 'account' }]);
    const attendance = auditMetadataRows(
      entry({ metadata: { present: 12, absent: 2, excused: 1, count: 15 } }),
      bg,
    );
    expect(attendance.map((row) => `${row.label}=${row.value}`)).toEqual([
      'Брой=15',
      'Присъстващи=12',
      'Отсъстващи=2',
      'Извинени=1',
    ]);
  });
});

describe('entityLink', () => {
  const allow = (ids: RouteId[]) => (id: RouteId) => ids.includes(id);

  it('links only when the viewer may open the route', () => {
    const announcement = { entityType: 'announcement', entityId: 'a 1' };
    expect(entityLink(announcement, allow([]))).toBeNull();
    expect(entityLink(announcement, allow(['contentEdit']))).toBe('/content/a%201/edit');
    expect(entityLink({ entityType: 'event', entityId: 'e1' }, allow(['eventDetail']))).toBe(
      '/events/e1',
    );
    expect(entityLink({ entityType: 'member', entityId: 'u-1' }, allow(['members']))).toBe(
      '/members?member=u-1',
    );
    expect(entityLink({ entityType: 'chapter', entityId: 'ch-1' }, allow(['chapter']))).toBe(
      '/chapter?c=ch-1',
    );
    expect(
      entityLink({ entityType: 'role_assignment', entityId: 'r' }, allow(['members'])),
    ).toBeNull();
    expect(entityLink({ entityType: 'event', entityId: '' }, allow(['eventDetail']))).toBeNull();
  });

  it('maps a ticket to the queue only when the queue is allowed', () => {
    const ticket = { entityType: 'ticket', entityId: 't-1' };
    expect(entityLink(ticket, allow([]))).toBeNull();
    expect(entityLink(ticket, allow(['helpdeskQueue']))).toBe('/helpdesk/queue?ticket=t-1');
  });
});

describe('csv rows', () => {
  it('has the fixed columns and keeps metadata out', () => {
    const rows = buildAuditCsvRows(
      [
        entry({
          metadata: { reason: 'secret reason' },
          summary: { kind: 'text', text: { en: '=1+1', bg: '=1+1' } },
        }),
        entry({ id: 'audit-2', actorId: null, actor: null, actorRole: 'system', scope: 'system' }),
      ],
      en,
      'en',
    );
    expect(rows[0]).toEqual([...AUDIT_CSV_COLUMNS]);
    expect(rows[1]).toEqual([
      'audit-1',
      '2026-12-01T10:00:00.000Z',
      'Ana',
      'sysadmin',
      'role.assigned',
      'Assigned role',
      'role_assignment',
      'abcdef0123456789',
      '',
      'system',
      '=1+1',
    ]);
    expect(rows[2]?.slice(2, 4)).toEqual(['', 'system']);
    expect(JSON.stringify(rows)).not.toContain('secret reason');
    expect(auditCsvFilename('2026-12-14')).toBe('audit-2026-12-14.csv');
  });

  it('shortens ids to their last 8 characters', () => {
    expect(shortId('abcdef0123456789')).toBe('23456789');
    expect(shortId('abc')).toBe('abc');
  });
});
