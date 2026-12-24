import { describe, expect, it } from 'vitest';

import { ticketListSchema, ticketViewSchema } from '@db/contracts/helpdesk';

import { ConflictError, ForbiddenError, NotFoundError, ValidationError } from '@/data/errors';
import { withRequestId } from '@/data/requestId';

import { createFakeSupabase, fail } from '../testing/fakeClient';
import { contractFixture, NOW_ISO, uuid } from '../testing/fixtures';
import { createSupabaseHelpdeskRepository } from './helpdeskRepository';

const requester = {
  id: uuid(1),
  displayName: { en: 'Martin Georgiev', bg: 'Мартин Георгиев' },
  avatarUrl: null,
};

function summary(n: number, overrides: Record<string, unknown> = {}) {
  return {
    id: uuid(300 + n),
    category: 'account',
    subject: `Subject ${n}`,
    status: 'open',
    requester,
    chapterId: uuid(100),
    messageCount: 1,
    lastSide: 'requester',
    createdAt: NOW_ISO,
    updatedAt: NOW_ISO,
    closedAt: null,
    ...overrides,
  };
}

function view(n: number, overrides: Record<string, unknown> = {}) {
  return contractFixture(ticketViewSchema, {
    ...summary(n),
    messages: [
      {
        id: uuid(400 + n),
        ticketId: uuid(300 + n),
        authorId: uuid(1),
        side: 'requester',
        body: 'Help please',
        createdAt: NOW_ISO,
      },
    ],
    ...overrides,
  });
}

const list = (items: unknown[], total = items.length) =>
  contractFixture(ticketListSchema, { items, total });

describe('helpdesk list', () => {
  it('sends the scope, the filters and the search key, with the limit and offset', async () => {
    const fake = createFakeSupabase({ rpc: { list_tickets: list([summary(1)]) } });
    const repo = createSupabaseHelpdeskRepository(fake.deps);
    const items = await repo.list({
      scope: 'queue',
      status: 'open',
      category: 'data',
      search: 'rit',
      limit: 20,
      offset: 40,
    });
    expect(items).toHaveLength(1);
    expect(fake.rpcCalls('list_tickets')[0]?.args).toEqual({
      p_query: {
        scope: 'queue',
        status: 'open',
        category: 'data',
        search: 'rit',
        limit: 20,
        offset: 40,
      },
    });
  });

  it('loops the pages up to total when there is no limit', async () => {
    const all = Array.from({ length: 130 }, (_, i) => summary(i + 1));
    const fake = createFakeSupabase({
      rpc: {
        list_tickets: (args: Record<string, unknown>) => {
          const q = args.p_query as { offset: number; limit: number };
          return list(all.slice(q.offset, q.offset + q.limit), all.length);
        },
      },
    });
    const items = await createSupabaseHelpdeskRepository(fake.deps).list({ scope: 'mine' });
    expect(items).toHaveLength(130);
    expect(
      fake.rpcCalls('list_tickets').map((c) => (c.args.p_query as { offset: number }).offset),
    ).toEqual([0, 100]);
  });

  it('stops at 500 rows', async () => {
    const fake = createFakeSupabase({
      rpc: {
        list_tickets: (args: Record<string, unknown>) => {
          const q = args.p_query as { offset: number; limit: number };
          return list(
            Array.from({ length: q.limit }, (_, i) => summary(q.offset + i + 1)),
            900,
          );
        },
      },
    });
    const items = await createSupabaseHelpdeskRepository(fake.deps).list({ scope: 'queue' });
    expect(items).toHaveLength(500);
  });

  it('signs the requester avatar', async () => {
    const withAvatar = summary(1, { requester: { ...requester, avatarUrl: 'u/me.png' } });
    const fake = createFakeSupabase({ rpc: { list_tickets: list([withAvatar]) } });
    const [first] = await createSupabaseHelpdeskRepository(fake.deps).list({
      scope: 'mine',
      limit: 5,
    });
    expect(first?.requester.avatarUrl).toMatch(/^https?:/);
  });
});

describe('helpdesk get and commands', () => {
  it('get rejects a malformed id as not found, without calling SQL', async () => {
    const fake = createFakeSupabase();
    await expect(createSupabaseHelpdeskRepository(fake.deps).get('t-1')).rejects.toBeInstanceOf(
      NotFoundError,
    );
    expect(fake.rpcCalls()).toHaveLength(0);
  });

  it('get maps PT404 to NotFoundError', async () => {
    const fake = createFakeSupabase({
      rpc: { get_ticket: fail({ code: 'PT404', message: 'not_found', details: '', hint: '' }) },
    });
    await expect(createSupabaseHelpdeskRepository(fake.deps).get(uuid(301))).rejects.toBeInstanceOf(
      NotFoundError,
    );
  });

  it('create sends the input and the request id', async () => {
    const created = view(1);
    const fake = createFakeSupabase({ rpc: { create_ticket: created } });
    const result = await withRequestId(uuid(900), () =>
      createSupabaseHelpdeskRepository(fake.deps).create({
        category: 'data',
        subject: 'S',
        body: 'B',
      }),
    );
    expect(result.id).toBe(created.id);
    expect(fake.rpcCalls('create_ticket')[0]?.args).toEqual({
      p_input: { category: 'data', subject: 'S', body: 'B' },
      p_request_id: uuid(900),
    });
  });

  it('reply passes the body string and returns the refreshed view', async () => {
    const fake = createFakeSupabase({ rpc: { reply_ticket: view(1, { status: 'answered' }) } });
    const result = await withRequestId(uuid(901), () =>
      createSupabaseHelpdeskRepository(fake.deps).reply(uuid(301), { body: 'Done' }),
    );
    expect(result.status).toBe('answered');
    expect(fake.rpcCalls('reply_ticket')[0]?.args).toEqual({
      p_ticket_id: uuid(301),
      p_body: 'Done',
      p_request_id: uuid(901),
    });
  });

  it('close and reopen carry request ids', async () => {
    const fake = createFakeSupabase({
      rpc: {
        close_ticket: view(1, { status: 'closed', closedAt: NOW_ISO }),
        reopen_ticket: view(1),
      },
    });
    const repo = createSupabaseHelpdeskRepository(fake.deps);
    await withRequestId(uuid(902), () => repo.close(uuid(301)));
    await withRequestId(uuid(903), () => repo.reopen(uuid(301)));
    expect(fake.rpcCalls('close_ticket')[0]?.args).toEqual({
      p_ticket_id: uuid(301),
      p_request_id: uuid(902),
    });
    expect(fake.rpcCalls('reopen_ticket')[0]?.args).toEqual({
      p_ticket_id: uuid(301),
      p_request_id: uuid(903),
    });
  });

  it('queueCounts returns open and answered', async () => {
    const fake = createFakeSupabase({ rpc: { queue_counts: { open: 3, answered: 2 } } });
    expect(await createSupabaseHelpdeskRepository(fake.deps).queueCounts()).toEqual({
      open: 3,
      answered: 2,
    });
  });
});

describe('helpdesk error mapping', () => {
  const run = (code: string, message: string, details = '', hint = '') => {
    const fake = createFakeSupabase({
      rpc: { create_ticket: fail({ code, message, details, hint }) },
    });
    return createSupabaseHelpdeskRepository(fake.deps).create({
      category: 'data',
      subject: 'S',
      body: 'B',
    });
  };

  it('the five-ticket cap is a validation error', async () => {
    await expect(run('PT422', 'helpdeskDb.errors.tooManyOpen')).rejects.toBeInstanceOf(
      ValidationError,
    );
  });

  it('a full thread is a conflict', async () => {
    await expect(run('PT409', 'helpdeskDb.errors.threadFull')).rejects.toBeInstanceOf(
      ConflictError,
    );
  });

  it('replying to one own ticket as an answerer is forbidden', async () => {
    await expect(run('PT403', 'dbCore.errors.forbidden', '', 'self_action')).rejects.toBeInstanceOf(
      ForbiddenError,
    );
  });
});

describe('supabase helpdesk adapter: the Europe coordinator setting (M2g.6 stub)', () => {
  it('answers "not set" without a database call until the setting has a read RPC', async () => {
    const fake = createFakeSupabase();
    const repo = createSupabaseHelpdeskRepository(fake.deps);
    await expect(repo.europeCoordinatorEmail()).resolves.toBeNull();
    expect(fake.calls).toEqual([]);
  });
});
