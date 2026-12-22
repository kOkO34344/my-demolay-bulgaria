/// <reference types="node" />
/**
 * M4a.12 integration test: the helpdesk against the local full stack
 * (`npm run test:integration -- helpdesk`). Signs in as the fixture personas and runs the real
 * adapter, so SQL decides who may raise, read and answer tickets.
 */
import { afterAll, describe, expect, it } from 'vitest';

import { ConflictError, ForbiddenError, NotFoundError, ValidationError } from '@/data/errors';
import type { Repositories } from '@/data/repositories';
import { idempotent } from '@/data/requestId';
import { e2eCredentials, personaTable, stackEnv } from '@/test/stack/env';

import { createSupabaseClient, createSwitchableStorage } from '../client';
import { createSupabaseRepositories } from '../index';
import type { SupabaseDeps } from '../rpc';
import { createUrlSigner } from '../storage';

const open: SupabaseDeps[] = [];

async function signIn(key: string): Promise<Repositories> {
  const record = personaTable()[key];
  if (!record) throw new Error(`unknown persona ${key}`);
  const env = stackEnv();
  const storage = createSwitchableStorage();
  const client = createSupabaseClient(
    { supabaseUrl: env.SUPABASE_URL, supabaseAnonKey: env.SUPABASE_ANON_KEY },
    { storage, autoRefreshToken: false },
  );
  const deps: SupabaseDeps = {
    client,
    env: { contractCheck: true, functionsEnabled: false },
    storage,
    signer: createUrlSigner(client),
  };
  open.push(deps);
  const repositories = createSupabaseRepositories(deps);
  await repositories.auth.login({
    username: record.email,
    password: e2eCredentials().password,
    remember: true,
  });
  await deps.client.rpc('onboarding_skip');
  return repositories;
}

afterAll(() => {
  for (const deps of open) deps.signer.dispose();
});

let counter = 0;
const run = Date.now().toString(36);
function unique(label: string): string {
  counter += 1;
  return `${label} ${run}-${counter}`;
}

const newTicket = (subject: string, body = 'Please help with this.') => ({
  category: 'account' as const,
  subject,
  body,
});

describe('helpdesk against the stack', () => {
  it('runs the lifecycle: create, queue, view audit, reply, notifications, close, reopen', async () => {
    const member = await signIn('u-member');
    const answerer = await signIn('u-admin');
    const subject = unique('Lifecycle');
    const secret = unique('secret-body-text');

    const created = await idempotent(() => member.helpdesk.create(newTicket(subject, secret)));
    expect(created).toMatchObject({ status: 'open', subject, lastSide: 'requester' });
    expect(created.messages).toHaveLength(1);

    const mine = await member.helpdesk.list({ scope: 'mine', search: subject });
    expect(mine.map((t) => t.id)).toEqual([created.id]);
    const queue = await answerer.helpdesk.list({ scope: 'queue', search: subject });
    expect(queue.map((t) => t.id)).toEqual([created.id]);
    const counts = await answerer.helpdesk.queueCounts();
    expect(counts.open).toBeGreaterThanOrEqual(1);

    // An answerer reading another's ticket is audited, with ids only.
    const seen = await answerer.helpdesk.get(created.id);
    expect(seen.messages[0]?.body).toBe(secret);
    const entries = await answerer.audit.list({ action: 'helpdesk.', pageSize: 100 });
    const own = entries.items.filter((entry) => entry.entityId === created.id);
    const actions = own.map((entry) => entry.action);
    expect(actions).toContain('helpdesk.ticket_viewed');
    expect(actions).toContain('helpdesk.ticket_created');
    // No ticket text anywhere in the audit rows.
    expect(JSON.stringify(own)).not.toContain(secret);
    expect(JSON.stringify(own)).not.toContain(subject);

    const replied = await idempotent(() =>
      answerer.helpdesk.reply(created.id, { body: 'Here is the answer.' }),
    );
    expect(replied).toMatchObject({ status: 'answered', lastSide: 'staff', messageCount: 2 });

    const [note] = await member.notifications.list({ filter: 'unread', limit: 5 });
    expect(JSON.stringify(note)).toContain('helpdeskDb.notifications.staffReplied');

    const closed = await idempotent(() => member.helpdesk.close(created.id));
    expect(closed.status).toBe('closed');
    await expect(
      idempotent(() => answerer.helpdesk.reply(created.id, { body: 'Too late' })),
    ).rejects.toBeInstanceOf(ConflictError);
    const reopened = await idempotent(() => member.helpdesk.reopen(created.id));
    expect(reopened.status).toBe('open');
    await idempotent(() => member.helpdesk.close(created.id));
  });

  it('refuses the queue to those without helpdesk.answer, and hides tickets from others', async () => {
    const member = await signIn('u-member');
    const treasurer = await signIn('u-treasurer');
    const officer = await signIn('u-officer');
    const created = await idempotent(() => member.helpdesk.create(newTicket(unique('Private'))));
    await expect(treasurer.helpdesk.list({ scope: 'queue' })).rejects.toBeInstanceOf(
      ForbiddenError,
    );
    await expect(officer.helpdesk.queueCounts()).rejects.toBeInstanceOf(ForbiddenError);
    await expect(treasurer.helpdesk.get(created.id)).rejects.toBeInstanceOf(NotFoundError);
    await idempotent(() => member.helpdesk.close(created.id));
  });

  it('an answerer cannot reply to their own ticket', async () => {
    const answerer = await signIn('u-national-officer');
    const own = await idempotent(() => answerer.helpdesk.create(newTicket(unique('Own'))));
    await expect(
      idempotent(() => answerer.helpdesk.reply(own.id, { body: 'Self answer' })),
    ).rejects.toMatchObject({ reason: 'self_action' });
    await idempotent(() => answerer.helpdesk.close(own.id));
  });

  it('the sixth open ticket is refused and a parent sees only their own', async () => {
    const parent = await signIn('u-parent');
    const ids: string[] = [];
    const waiting = (await parent.helpdesk.list({ scope: 'mine' })).filter(
      (t) => t.status !== 'closed',
    ).length;
    for (let i = waiting; i < 5; i += 1) {
      const t = await idempotent(() => parent.helpdesk.create(newTicket(unique('Cap'))));
      ids.push(t.id);
    }
    const error: unknown = await idempotent(() =>
      parent.helpdesk.create(newTicket(unique('Cap'))),
    ).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ValidationError);
    expect((await parent.helpdesk.list({ scope: 'mine' })).length).toBeGreaterThanOrEqual(5);
    for (const id of ids) await idempotent(() => parent.helpdesk.close(id));
  });

  it('a thread stops at 50 messages', async () => {
    const member = await signIn('u-member');
    const answerer = await signIn('u-admin');
    let ticket = await idempotent(() => member.helpdesk.create(newTicket(unique('Thread'))));
    let failure: unknown;
    for (let i = 0; i < 60 && !failure; i += 1) {
      const side = i % 2 === 0 ? answerer : member;
      try {
        ticket = await idempotent(() => side.helpdesk.reply(ticket.id, { body: `Message ${i}` }));
      } catch (error) {
        failure = error;
      }
    }
    expect(failure).toBeInstanceOf(ConflictError);
    expect(ticket.messageCount).toBe(50);
    await idempotent(() => member.helpdesk.close(ticket.id));
  });
});
