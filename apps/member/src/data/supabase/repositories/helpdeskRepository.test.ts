import { describe, expect, it } from 'vitest';

import {
  ticketListSchema,
  ticketQueueCountsSchema,
  ticketViewSchema,
} from '@db/contracts/helpdesk';

import { ConflictError, ForbiddenError, NotFoundError, ValidationError } from '@/data/errors';
import { idempotent } from '@/data/requestId';

import { createFakeSupabase, fail } from '../testing/fakeClient';
import { contractFixture, NOW_ISO, uuid } from '../testing/fixtures';
import { createSupabaseHelpdeskRepository } from './helpdeskRepository';

/** Any request id (a fresh UUID per user action). */
const ANY_ID = expect.any(String) as string;

const TICKET_ID = uuid(900);

function summary(n: number) {
  return {
    id: uuid(1000 + n),
    category: 'account',
    subject: `Question ${n}`,
    status: 'open',
    requester: { id: uuid(1), displayName: { en: 'Ana', bg: 'Ана' }, avatarUrl: null },
    chapterId: uuid(100),
    messageCount: 1,
    lastSide: 'requester',
    createdAt: NOW_ISO,
    updatedAt: NOW_ISO,
    closedAt: null,
  };
}

const ticket = () =>
  contractFixture(ticketViewSchema, {
    ...summary(0),
    id: TICKET_ID,
    messages: [
      {
        id: uuid(2000),
        ticketId: TICKET_ID,
        authorId: uuid(1),
        side: 'requester',
        body: 'Help',
        createdAt: NOW_ISO,
      },
    ],
  });

const page = (from: number, count: number, total: number) =>
  contractFixture(ticketListSchema, {
    items: Array.from({ length: count }, (_, i) => summary(from + i)),
    total,
  });

describe('helpdesk list', () => {
  it('sends only the keys SQL knows and drops "all" filters', async () => {
    const fake = createFakeSupabase({ rpc: { list_tickets: page(0, 2, 2) } });
    const items = await createSupabaseHelpdeskRepository(fake.deps).list({
      scope: 'queue',
      status: 'all',
      category: 'technical',
      search: ' login ',
      limit: 20,
      offset: 40,
    });
    expect(items).toHaveLength(2);
    expect(fake.rpcCalls('list_tickets')[0]?.args).toEqual({
      p_query: { scope: 'queue', category: 'technical', search: 'login', limit: 20, offset: 40 },
    });
  });

  it('loops the pages up to the total when no limit is given', async () => {
    let call = 0;
    const fake = createFakeSupabase({
      rpc: { list_tickets: () => (call++ === 0 ? page(0, 100, 130) : page(100, 30, 130)) },
    });
    const items = await createSupabaseHelpdeskRepository(fake.deps).list({ scope: 'mine' });
    expect(items).toHaveLength(130);
    expect(fake.rpcCalls('list_tickets').map((c) => c.args.p_query)).toEqual([
      { scope: 'mine', limit: 100, offset: 0 },
      { scope: 'mine', limit: 100, offset: 100 },
    ]);
  });
});

describe('helpdesk commands', () => {
  it('create, reply, close and reopen carry the request id and the SQL argument names', async () => {
    const fake = createFakeSupabase({
      rpc: {
        create_ticket: ticket(),
        reply_ticket: ticket(),
        close_ticket: ticket(),
        reopen_ticket: ticket(),
      },
    });
    const repo = createSupabaseHelpdeskRepository(fake.deps);
    await idempotent(() => repo.create({ category: 'data', subject: 'S', body: 'B' }));
    await idempotent(() => repo.reply(TICKET_ID, { body: 'Thanks' }));
    await idempotent(() => repo.close(TICKET_ID));
    await idempotent(() => repo.reopen(TICKET_ID));
    expect(fake.rpcCalls('create_ticket')[0]?.args).toMatchObject({
      p_input: { category: 'data', subject: 'S', body: 'B' },
    });
    expect(fake.rpcCalls('reply_ticket')[0]?.args).toMatchObject({
      p_ticket_id: TICKET_ID,
      p_body: 'Thanks',
    });
    for (const name of ['create_ticket', 'reply_ticket', 'close_ticket', 'reopen_ticket']) {
      expect(fake.rpcCalls(name)[0]?.args.p_request_id, name).toEqual(ANY_ID);
    }
    expect(fake.rpcCalls('close_ticket')[0]?.args).toHaveProperty('p_ticket_id', TICKET_ID);
  });

  it('get does not call SQL for a malformed id', async () => {
    const fake = createFakeSupabase();
    await expect(createSupabaseHelpdeskRepository(fake.deps).get('t-1')).rejects.toBeInstanceOf(
      NotFoundError,
    );
    expect(fake.rpcCalls()).toHaveLength(0);
  });

  it('maps the SQL limits to typed errors', async () => {
    const fake = createFakeSupabase({
      rpc: {
        create_ticket: fail({
          code: 'PT422',
          message: 'helpdeskDb.errors.tooManyOpen',
          details: null,
          hint: null,
        }),
        reply_ticket: fail({
          code: 'PT409',
          message: 'helpdeskDb.errors.threadFull',
          details: null,
          hint: null,
        }),
        close_ticket: fail({
          code: 'PT403',
          message: 'dbCore.errors.forbidden',
          details: null,
          hint: 'self_action',
        }),
      },
    });
    const repo = createSupabaseHelpdeskRepository(fake.deps);
    const create = await repo
      .create({ category: 'data', subject: 'S', body: 'B' })
      .catch((e: unknown) => e);
    expect(create).toBeInstanceOf(ValidationError);
    expect((create as ValidationError).formErrorKey).toBe('helpdeskDb.errors.tooManyOpen');
    await expect(repo.reply(TICKET_ID, { body: 'x' })).rejects.toBeInstanceOf(ConflictError);
    await expect(repo.close(TICKET_ID)).rejects.toBeInstanceOf(ForbiddenError);
  });

  it('queueCounts reads the counts', async () => {
    const counts = contractFixture(ticketQueueCountsSchema, { open: 3, answered: 1 });
    const fake = createFakeSupabase({ rpc: { queue_counts: counts } });
    expect(await createSupabaseHelpdeskRepository(fake.deps).queueCounts()).toEqual(counts);
  });
});
