import { describe, expect, it } from 'vitest';

import { db } from '@/data/store';
import type { SpecialAssignment } from '@/domain';

import { SEED_IDS } from '../seed';
import { auditEntries, signInAs, signInAsCustom } from '../testing';

import { createMockAuditRepository } from './auditRepository';
import { createMockMemberRepository } from './memberRepository';
import { createMockPostRepository } from './postRepository';

const audit = createMockAuditRepository();
const posts = createMockPostRepository();

/** A special assignment of audit.read.chapter only, for the chapter-only reader. */
function chapterAuditReader(): SpecialAssignment {
  return {
    id: 'sa-test',
    userId: 'u-x',
    permission: 'audit.read.chapter',
    scope: { level: 'chapter', chapterIds: ['ch-1'] },
    startsAt: '2020-01-01T00:00:00.000Z',
    endsAt: '2099-01-01T00:00:00.000Z',
    reason: 'Test grant.',
    approverId: 'u-advisor',
    createdBy: 'u-admin',
    createdAt: '2020-01-01T00:00:00.000Z',
    revokedAt: null,
    revokedBy: null,
    revokeReason: null,
  };
}

describe('audit repository — scope filtering', () => {
  it('refuses everyone without an audit permission (audit_list gate), not an empty page', async () => {
    for (const persona of [
      'active_member',
      'chapter_secretary',
      'chapter_chairman',
      'national_coordinator',
    ] as const) {
      signInAs(persona);
      await expect(audit.list()).rejects.toMatchObject({ code: 'forbidden' });
      await expect(audit.exportEntries()).rejects.toMatchObject({ code: 'forbidden' });
    }
  });

  it('administrators see everything, newest first, with filters and pagination', async () => {
    signInAs('sysadmin');
    const all = await audit.list({ pageSize: 100 });
    expect(all.total).toBe(db.count('auditLog'));
    expect(all.items).toHaveLength(Math.min(100, all.total));
    expect([...all.items].sort((a, b) => b.at.localeCompare(a.at))).toEqual(all.items);
    expect(all.items.some((e) => e.actor === null)).toBe(true); // system (synchronisation)
    const postsOnly = await audit.list({ action: 'post.', pageSize: 100 });
    expect(postsOnly.items.every((e) => e.action.startsWith('post.'))).toBe(true);
    const national = await audit.list({ chapterId: null, pageSize: 100 });
    expect(national.items.every((e) => e.chapterId === null)).toBe(true);
    const page2 = await audit.list({ page: 2, pageSize: 10 });
    expect(page2).toMatchObject({ page: 2, pageSize: 10, total: all.total });
    expect(page2.items[0]?.id).toBe(all.items[10]?.id);
    const byActor = await audit.list({ actorId: 'u-advisor', pageSize: 100 });
    expect(byActor.items.every((e) => e.actorId === 'u-advisor')).toBe(true);
  });

  it('A2: page size defaults to 25 and is capped at 100; a page below 1 is page 1', async () => {
    signInAs('sysadmin');
    expect((await audit.list()).pageSize).toBe(25);
    expect((await audit.list({ pageSize: 500 })).pageSize).toBe(100);
    expect((await audit.list({ page: 0 })).page).toBe(1);
  });

  it('A4: an unparsable from or to is a validation error naming the field', async () => {
    signInAs('sysadmin');
    await expect(audit.list({ from: 'yesterday' })).rejects.toMatchObject({
      code: 'validation',
      formErrorKey: 'comms.errors.invalidQuery',
      fieldErrors: { from: 'comms.errors.invalidQuery' },
    });
    await expect(audit.list({ to: 'nope' })).rejects.toMatchObject({
      fieldErrors: { to: 'comms.errors.invalidQuery' },
    });
  });

  it('A4: from and to compare timestamps, not strings', async () => {
    signInAs('sysadmin');
    const all = await audit.list({ pageSize: 100 });
    const middle = all.items[10];
    if (!middle) throw new Error('seed has too few entries');
    // The same instant written with an offset: a string comparison would get this wrong.
    const offset = new Date(Date.parse(middle.at) - 3 * 3_600_000)
      .toISOString()
      .replace('Z', '')
      .replace(/\.\d+$/, '')
      .concat('-03:00');
    expect((await audit.list({ from: offset, pageSize: 100 })).total).toBe(
      (await audit.list({ from: middle.at, pageSize: 100 })).total,
    );
    const from = await audit.list({ from: middle.at, pageSize: 100 });
    expect(from.items.every((e) => Date.parse(e.at) >= Date.parse(middle.at))).toBe(true);
    expect(from.items.some((e) => e.id === middle.id)).toBe(true);
    const to = await audit.list({ to: middle.at, pageSize: 100 });
    expect(to.items.every((e) => Date.parse(e.at) <= Date.parse(middle.at))).toBe(true);
  });

  it('A5: search matches the summary key plus the JSON of its params only', async () => {
    signInAs('sysadmin');
    const entry = db.list('auditLog').find((e) => e.summary.kind === 'key');
    if (!entry || entry.summary.kind !== 'key') throw new Error('seed has no key summary');
    const byKey = await audit.list({ search: entry.summary.key.toUpperCase(), pageSize: 100 });
    expect(byKey.items.some((e) => e.id === entry.id)).toBe(true);
    // The action code, the entity id and the actor name are not searched.
    expect((await audit.list({ search: 'special_assignment.revoked' })).total).toBe(0);
    expect((await audit.list({ search: 'audit-seed-001' })).total).toBe(0);
  });

  it('A3: entity and member history return at most 500 entries, newest first', async () => {
    signInAs('sysadmin');
    const template = db.list('auditLog')[0]!;
    db.transaction(() => {
      for (let i = 0; i < 520; i += 1) {
        db.upsert('auditLog', {
          ...template,
          id: `audit-bulk-${String(i).padStart(4, '0')}`,
          entityType: 'announcement',
          entityId: 'bulk-post',
          actorId: 'u-bulk',
        });
      }
    });
    expect(await audit.forEntity('announcement', 'bulk-post')).toHaveLength(500);
    expect(await audit.forMember('u-bulk')).toHaveLength(500);
  });

  it('A6: export needs audit.read.national, is capped, and writes one audit.exported entry', async () => {
    signInAsCustom({ specialAssignments: [chapterAuditReader()] });
    await expect(audit.list()).resolves.toMatchObject({ page: 1 });
    await expect(audit.exportEntries()).rejects.toMatchObject({ code: 'forbidden' });
    expect(auditEntries('audit.exported')).toHaveLength(0);

    signInAs('sysadmin');
    const before = db.count('auditLog');
    const entries = await audit.exportEntries({ action: 'post.', chapterId: 'ch-1', pageSize: 3 });
    expect(entries.length).toBeGreaterThan(0);
    expect(entries.every((e) => e.action.startsWith('post.') && e.chapterId === 'ch-1')).toBe(true);
    expect(db.count('auditLog')).toBe(before + 1);
    const [written] = auditEntries('audit.exported');
    expect(written).toMatchObject({
      entityType: 'audit',
      entityId: '',
      chapterId: null,
      summary: { kind: 'key', key: 'comms.audit.auditExported', params: { count: entries.length } },
      metadata: { filterKeys: ['action', 'chapterId'], rowCount: entries.length },
    });
  });

  it('A6: export returns at most 5000 entries', async () => {
    signInAs('sysadmin');
    const template = db.list('auditLog')[0]!;
    db.transaction(() => {
      for (let i = 0; i < 5100; i += 1) {
        db.upsert('auditLog', { ...template, id: `audit-bulk-${String(i).padStart(5, '0')}` });
      }
    });
    expect(await audit.exportEntries()).toHaveLength(5000);
    expect(auditEntries('audit.exported')[0]?.metadata).toMatchObject({ rowCount: 5000 });
  });

  it('A7: rows with codes this build does not know are returned as they are', async () => {
    signInAs('sysadmin');
    db.upsert('auditLog', {
      ...db.list('auditLog')[0]!,
      id: 'audit-future',
      action: 'x.y' as never,
      entityType: 'gadget' as never,
      actorRole: 'system' as never,
      scope: 'system',
      actorId: null,
    });
    const found = (await audit.list({ pageSize: 100 })).items.find((e) => e.id === 'audit-future');
    expect(found).toMatchObject({ action: 'x.y', entityType: 'gadget', actorRole: 'system' });
  });

  it('entity history is visible to the people who manage that entity', async () => {
    signInAs('chapter_secretary');
    await posts.update(SEED_IDS.posts.officerDraft, {
      translations: db.require('announcements', SEED_IDS.posts.officerDraft).translations,
      audience: { scope: 'chapter', chapterIds: ['ch-1'], visibility: 'all_members' },
      pinned: false,
      attachments: [],
      relatedIds: [],
      photos: [],
      publicMirror: false,
    });
    const history = await audit.forEntity('announcement', SEED_IDS.posts.officerDraft);
    expect(history[0]).toMatchObject({ action: 'post.updated', actor: { id: 'u-officer' } });
    signInAs('active_member');
    expect(await audit.forEntity('announcement', SEED_IDS.posts.officerDraft)).toEqual([]);
  });

  it('member history lists actions by or about the member', async () => {
    signInAs('sysadmin');
    const history = await audit.forMember('u-officer');
    expect(history.length).toBeGreaterThan(0);
    expect(
      history.every((e) => e.actorId === 'u-officer' || e.entityId.includes('u-officer')),
    ).toBe(true);
  });

  it('member history is readable by those who manage the member, within their chapter', async () => {
    const members = createMockMemberRepository();
    signInAs('sysadmin');
    await members.setStatus({ userId: 'u-p06', status: 'active', reason: 'Dues paid in full.' });
    await members.setStatus({ userId: 'u-s07', status: 'suspended', reason: 'Dues unpaid.' });
    signInAs('chapter_secretary');
    const own = await audit.forEntity('member', 'u-s07');
    expect(own.some((e) => e.action === 'member.status_changed')).toBe(true);
    expect(await audit.forEntity('member', 'u-p06')).toEqual([]);
    signInAs('active_member');
    expect(await audit.forEntity('member', 'u-s07')).toEqual([]);
  });
});
