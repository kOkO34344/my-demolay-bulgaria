import { describe, expect, it } from 'vitest';

import { auditLogEntryViewDbSchema } from '@db/contracts/comms-audit';

import { ForbiddenError, ValidationError } from '@/data/errors';

import { createFakeSupabase, fail } from '../testing/fakeClient';
import { contractFixture, uuid } from '../testing/fixtures';
import { createSupabaseAuditRepository } from './auditRepository';

const text = (en: string, bg: string = en) => ({ en, bg });

function entry(overrides: Record<string, unknown> = {}) {
  return contractFixture(auditLogEntryViewDbSchema, {
    id: '42',
    at: '2026-12-21T10:00:00.000Z',
    actorId: uuid(1),
    actorRole: 'chapter_chairman',
    action: 'notification.broadcast',
    entityType: 'notification',
    entityId: uuid(5),
    chapterId: uuid(100),
    scope: 'chapter',
    summary: { kind: 'key', key: 'messages.audit.broadcast_one', params: { count: 1 } },
    metadata: { fields: ['a', 'b'], recipientCount: 1 },
    actor: { id: uuid(1), displayName: text('Ann'), avatarUrl: `${uuid(1)}/avatar/a.jpg` },
    ...overrides,
  });
}

describe('audit.list', () => {
  const page = { items: [entry()], total: 1, page: 1, pageSize: 25 };

  it('sends only the keys SQL reads and only valid UUIDs for actorId and chapterId', async () => {
    const fake = createFakeSupabase({ rpc: { audit_list: page } });
    const repo = createSupabaseAuditRepository(fake.deps);
    await repo.list({
      search: 'x',
      action: 'post.',
      entityType: 'all',
      actorId: 'not-a-uuid',
      chapterId: 'ch-1',
      page: 2,
      pageSize: 10,
    });
    await repo.list({ actorId: uuid(1), chapterId: null });
    await repo.list({ chapterId: uuid(100) });
    const queries = fake.rpcCalls('audit_list').map((c) => c.args.p_query);
    expect(queries[0]).toEqual({
      search: 'x',
      action: 'post.',
      entityType: 'all',
      page: 2,
      pageSize: 10,
    });
    expect(queries[1]).toEqual({ actorId: uuid(1), chapterId: null });
    expect(queries[2]).toEqual({ chapterId: uuid(100) });
  });

  it('maps the page, keeps string codes and array metadata, and signs the actor avatar', async () => {
    const fake = createFakeSupabase({
      rpc: {
        audit_list: { ...page, items: [entry(), entry({ id: '41', actorId: null, actor: null })] },
      },
    });
    const result = await createSupabaseAuditRepository(fake.deps).list();
    expect(result).toMatchObject({ total: 1, page: 1, pageSize: 25 });
    expect(result.items[0]?.id).toBe('42');
    expect(result.items[0]?.metadata.fields).toEqual(['a', 'b']);
    expect(result.items[0]?.actor?.avatarUrl).toMatch(/^https?:/);
    expect(result.items[1]?.actor).toBeNull();
  });

  it('reads the codes in summaries as texts', async () => {
    const items = [
      entry({
        summary: {
          kind: 'key',
          key: 'messages.audit.roleSynced',
          params: { name: text('Ann'), role: 'ch_sec', scope: 'chapter' },
        },
      }),
    ];
    const fake = createFakeSupabase({ rpc: { audit_list: { ...page, items } } });
    const result = await createSupabaseAuditRepository(fake.deps).list();
    expect(result.items[0]?.summary).toMatchObject({
      params: { role: { en: 'Chapter Secretary' }, scope: { en: 'Chapter' } },
    });
  });

  it('maps a refusal and an invalid query', async () => {
    const refused = createFakeSupabase({
      rpc: {
        audit_list: () =>
          fail({
            code: 'PT403',
            message: 'dbCore.errors.forbidden',
            details: null,
            hint: 'permission_denied',
          }),
      },
    });
    await expect(createSupabaseAuditRepository(refused.deps).list()).rejects.toBeInstanceOf(
      ForbiddenError,
    );
    const invalid = createFakeSupabase({
      rpc: {
        audit_list: () =>
          fail({
            code: 'PT422',
            message: 'comms.errors.invalidQuery',
            details: JSON.stringify({ from: 'invalid' }),
            hint: null,
          }),
      },
    });
    await expect(createSupabaseAuditRepository(invalid.deps).list()).rejects.toBeInstanceOf(
      ValidationError,
    );
  });
});

describe('audit history and export', () => {
  it('forEntity and forMember resolve [] for people without audit permission', async () => {
    const fake = createFakeSupabase({ rpc: { audit_for_entity: [], audit_for_member: [] } });
    const repo = createSupabaseAuditRepository(fake.deps);
    expect(await repo.forEntity('event', uuid(7))).toEqual([]);
    expect(await repo.forMember(uuid(1))).toEqual([]);
    expect(fake.rpcCalls('audit_for_entity')[0]?.args).toEqual({
      p_entity_type: 'event',
      p_entity_id: uuid(7),
    });
    expect(fake.rpcCalls('audit_for_member')[0]?.args).toEqual({ p_user_id: uuid(1) });
  });

  it('forMember with a non-UUID id resolves [] without a call', async () => {
    const fake = createFakeSupabase({ rpc: {} });
    expect(await createSupabaseAuditRepository(fake.deps).forMember('u-1')).toEqual([]);
    expect(fake.rpcCalls()).toHaveLength(0);
  });

  it('exportEntries sends the filter without paging keys and returns the entries', async () => {
    const fake = createFakeSupabase({ rpc: { audit_export: [entry()] } });
    const rows = await createSupabaseAuditRepository(fake.deps).exportEntries({
      action: 'post.',
      page: 3,
      pageSize: 10,
    });
    expect(rows).toHaveLength(1);
    expect(fake.rpcCalls('audit_export')[0]?.args).toEqual({ p_query: { action: 'post.' } });
  });
});
