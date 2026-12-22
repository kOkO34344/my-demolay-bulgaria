/// <reference types="node" />
/**
 * M4a.12 integration test: the helpdesk against the local full stack
 * (`npm run test:integration -- helpdesk`). The real adapter as the fixture personas: a member
 * writes, an answerer replies from the queue, the limits arrive as typed errors.
 */
import { afterAll, describe, expect, it } from 'vitest';

import { ForbiddenError } from '@/data/errors';
import { idempotent } from '@/data/requestId';

import { closeSignIns, signInPersona } from '../testing/stackSignIn';

afterAll(() => closeSignIns());

const run = Date.now().toString(36);

describe('helpdesk against the stack', () => {
  it('a member creates, an answerer replies from the queue, the member closes and reopens', async () => {
    const member = (await signInPersona('u-member')).repositories;
    // Keep the five-ticket cap free for the run.
    for (const ticket of await member.helpdesk.list({ scope: 'mine' })) {
      if (ticket.status !== 'closed') await idempotent(() => member.helpdesk.close(ticket.id));
    }
    const created = await idempotent(() =>
      member.helpdesk.create({
        category: 'technical',
        subject: `Cannot log in ${run}`,
        body: 'Help please',
      }),
    );
    expect(created).toMatchObject({ status: 'open', messageCount: 1 });

    const answerer = (await signInPersona('u-admin')).repositories;
    const queue = await answerer.helpdesk.list({ scope: 'queue', status: 'open' });
    expect(queue.map((ticket) => ticket.id)).toContain(created.id);
    expect((await answerer.helpdesk.queueCounts()).open).toBeGreaterThan(0);
    const read = await answerer.helpdesk.get(created.id);
    expect(read.messages).toHaveLength(1);
    const replied = await idempotent(() =>
      answerer.helpdesk.reply(created.id, { body: 'Try again now' }),
    );
    expect(replied).toMatchObject({ status: 'answered', messageCount: 2 });

    const closed = await idempotent(() => member.helpdesk.close(created.id));
    expect(closed.status).toBe('closed');
    const reopened = await idempotent(() => member.helpdesk.reopen(created.id));
    expect(reopened.status).not.toBe('closed');
    await idempotent(() => member.helpdesk.close(created.id));
  });

  it('u-treasurer and u-officer are refused the queue counts', async () => {
    for (const key of ['u-treasurer', 'u-officer']) {
      const { repositories } = await signInPersona(key);
      expect(
        await repositories.helpdesk.queueCounts().catch((e: unknown) => e),
        key,
      ).toBeInstanceOf(ForbiddenError);
    }
  });

  it('a member sees only their own tickets', async () => {
    const parent = (await signInPersona('u-parent')).repositories;
    const mine = await parent.helpdesk.list({ scope: 'mine' });
    const member = (await signInPersona('u-member')).repositories;
    const theirs = new Set(
      (await member.helpdesk.list({ scope: 'mine' })).map((ticket) => ticket.id),
    );
    expect(mine.some((ticket) => theirs.has(ticket.id))).toBe(false);
  });
});
