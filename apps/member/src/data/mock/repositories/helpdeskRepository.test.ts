import { describe, expect, it } from 'vitest';

import { ConflictError, ForbiddenError, NotFoundError, ValidationError } from '@/data/errors';
import type { TicketCreateInput } from '@/domain';

import { buildSeedState } from '../seed';
import { auditEntries, notificationsOf, signInAs, signInAsCustom } from '../testing';
import { createMockHelpdeskRepository } from './helpdeskRepository';

const helpdesk = createMockHelpdeskRepository();

const draft = (over: Partial<TicketCreateInput> = {}): TicketCreateInput => ({
  category: 'other',
  subject: 'A question',
  body: 'Some words',
  ...over,
});

const reject = (promise: Promise<unknown>) =>
  promise.then(
    () => null,
    (e: unknown) => e,
  );

describe('seed', () => {
  it('has four fictional tickets: 2 open, 1 answered, 1 closed, and no notifications or audit', () => {
    const { collections } = buildSeedState(new Date());
    const tickets = Object.values(collections.tickets);
    expect(tickets.map((t) => t.id).sort()).toEqual([
      'tk-member-login',
      'tk-officer-export',
      'tk-parent-link',
      'tk-treasurer-event',
    ]);
    const count = (s: string) => tickets.filter((t) => t.status === s).length;
    expect([count('open'), count('answered'), count('closed')]).toEqual([2, 1, 1]);
    expect(
      Object.values(collections.ticketMessages).filter((m) => m.ticketId === 'tk-officer-export'),
    ).toHaveLength(3);
    expect(Object.values(collections.auditLog).some((e) => e.entityType === 'ticket')).toBe(false);
    expect(
      Object.values(collections.notifications).some((n) => n.link?.entityType === 'ticket'),
    ).toBe(false);
  });
});

describe('visibility', () => {
  it('lists only the caller own tickets for scope mine', async () => {
    signInAs('active_member');
    const rows = await helpdesk.list({ scope: 'mine' });
    expect(rows.map((r) => r.id)).toEqual(['tk-member-login']);
    expect(rows[0]).toMatchObject({ status: 'answered', messageCount: 2, lastSide: 'staff' });
    expect(rows[0]?.requester.avatarUrl).toBeNull();
  });

  it('masks another person ticket as not found, for get and every command', async () => {
    signInAs('active_member');
    for (const call of [
      () => helpdesk.get('tk-parent-link'),
      () => helpdesk.reply('tk-parent-link', { body: 'x' }),
      () => helpdesk.close('tk-parent-link'),
      () => helpdesk.reopen('tk-officer-export'),
    ]) {
      expect(await reject(call())).toBeInstanceOf(NotFoundError);
    }
    expect(await reject(helpdesk.get('tk-nope'))).toBeInstanceOf(NotFoundError);
  });

  it('refuses the queue and the counts without helpdesk.answer', async () => {
    signInAs('active_member');
    const error = await reject(helpdesk.list({ scope: 'queue' }));
    expect(error).toBeInstanceOf(ForbiddenError);
    expect((error as ForbiddenError).permission).toBe('helpdesk.answer');
    expect(await reject(helpdesk.queueCounts())).toBeInstanceOf(ForbiddenError);
  });

  it('refuses a National Representative who is not an answerer', async () => {
    signInAsCustom({ roles: [{ role: 'nat_rep', scope: { level: 'national' } }] });
    expect(await reject(helpdesk.list({ scope: 'queue' }))).toBeInstanceOf(ForbiddenError);
    expect(await reject(helpdesk.get('tk-parent-link'))).toBeInstanceOf(NotFoundError);
  });

  it('lets the administrator, the coordinator and an Executive Director list the queue', async () => {
    for (const login of [
      () => signInAs('sysadmin'),
      () => signInAs('national_coordinator'),
      () => signInAsCustom({ roles: [{ role: 'exec_director', scope: { level: 'national' } }] }),
    ]) {
      login();
      const rows = await helpdesk.list({ scope: 'queue' });
      expect(rows).toHaveLength(4);
      expect(await helpdesk.queueCounts()).toEqual({ open: 2, answered: 1 });
    }
  });

  it('sorts the queue oldest open first and filters by status, category and text', async () => {
    signInAs('sysadmin');
    const open = await helpdesk.list({ scope: 'queue', status: 'open' });
    expect(open.map((r) => r.id)).toEqual(['tk-parent-link', 'tk-treasurer-event']);
    const all = await helpdesk.list({ scope: 'queue' });
    expect(all.map((r) => r.status)).toEqual(['open', 'open', 'answered', 'closed']);
    expect((await helpdesk.list({ scope: 'queue', category: 'event' })).map((r) => r.id)).toEqual([
      'tk-treasurer-event',
    ]);
    expect((await helpdesk.list({ scope: 'queue', search: 'ТЕЛЕФОН' })).map((r) => r.id)).toEqual([
      'tk-member-login',
    ]);
    expect((await helpdesk.list({ scope: 'queue', search: 'phone' })).map((r) => r.id)).toEqual([
      'tk-member-login',
    ]);
    expect(await helpdesk.list({ scope: 'queue', limit: 1, offset: 1 })).toHaveLength(1);
  });
});

describe('create', () => {
  it('validates, then stores a ticket with one message, an audit entry and notifications', async () => {
    signInAs('active_member');
    const error = await reject(helpdesk.create(draft({ subject: ' ' })));
    expect(error).toBeInstanceOf(ValidationError);
    expect((error as ValidationError).fieldErrors).toHaveProperty('subject');

    const ticket = await helpdesk.create(draft({ subject: 'Secret subject', body: 'Secret body' }));
    expect(ticket).toMatchObject({ status: 'open', messageCount: 1, chapterId: 'ch-1' });
    expect(ticket.messages[0]).toMatchObject({ side: 'requester', body: 'Secret body' });

    const [entry] = auditEntries('helpdesk.ticket_created', ticket.id);
    expect(entry).toMatchObject({ entityType: 'ticket', chapterId: 'ch-1' });
    expect(Object.keys(entry?.metadata ?? {}).sort()).toEqual(['category', 'messageCount']);
    expect(JSON.stringify(entry)).not.toContain('Secret');

    for (const userId of ['u-admin', 'u-national-officer']) {
      const [note] = notificationsOf(userId).filter((n) => n.link?.entityId === ticket.id);
      expect(note?.link).toEqual({
        to: `/helpdesk/queue?ticket=${ticket.id}`,
        entityType: 'ticket',
        entityId: ticket.id,
      });
      expect(note?.category).toBe('system');
      expect(note?.title).toEqual({ kind: 'key', key: 'helpdeskDb.notifications.newTicket.title' });
      expect(JSON.stringify(note)).not.toContain('Secret');
    }
    expect(notificationsOf('u-member').some((n) => n.link?.entityId === ticket.id)).toBe(false);
  });

  it('notifies every answerer except the actor when an answerer raises a ticket', async () => {
    signInAs('sysadmin');
    const ticket = await helpdesk.create(draft());
    expect(notificationsOf('u-admin').some((n) => n.link?.entityId === ticket.id)).toBe(false);
    expect(notificationsOf('u-national-officer').some((n) => n.link?.entityId === ticket.id)).toBe(
      true,
    );
  });

  it('holds a cap of 5 tickets open or answered', async () => {
    signInAs('active_member');
    for (let i = 0; i < 4; i += 1) await helpdesk.create(draft({ subject: `T${i}` }));
    const error = await reject(helpdesk.create(draft()));
    expect(error).toBeInstanceOf(ValidationError);
    expect((error as ValidationError).formErrorKey).toBe('helpdeskDb.errors.tooManyOpen');
    // closing one frees a place
    await helpdesk.close('tk-member-login');
    await expect(helpdesk.create(draft())).resolves.toBeDefined();
  });
});

describe('reply, close and reopen', () => {
  it('moves answered to open on a requester reply and notifies the answerers', async () => {
    signInAs('active_member');
    const view = await helpdesk.reply('tk-member-login', { body: 'Thank you' });
    expect(view).toMatchObject({ status: 'open', messageCount: 3, lastSide: 'requester' });
    const [note] = notificationsOf('u-admin').filter((n) => n.link?.entityId === 'tk-member-login');
    expect(note?.link?.to).toBe('/helpdesk/queue?ticket=tk-member-login');
    expect(note?.title).toEqual({
      kind: 'key',
      key: 'helpdeskDb.notifications.requesterReplied.title',
    });
    expect(auditEntries('helpdesk.ticket_replied', 'tk-member-login')).toHaveLength(1);
  });

  it('moves open to answered on a staff reply and notifies the requester with no params', async () => {
    signInAs('sysadmin');
    const view = await helpdesk.reply('tk-parent-link', { body: 'Fixed' });
    expect(view).toMatchObject({ status: 'answered', lastSide: 'staff' });
    const [note] = notificationsOf('u-parent').filter((n) => n.link?.entityId === 'tk-parent-link');
    expect(note?.link).toEqual({
      to: '/helpdesk?ticket=tk-parent-link',
      entityType: 'ticket',
      entityId: 'tk-parent-link',
    });
    expect(note?.title).toEqual({
      kind: 'key',
      key: 'helpdeskDb.notifications.staffReplied.title',
    });
    expect(note?.body).toEqual({ kind: 'key', key: 'helpdeskDb.notifications.staffReplied.body' });
    expect(JSON.stringify(note)).not.toContain('params');
    const [entry] = auditEntries('helpdesk.ticket_replied', 'tk-parent-link');
    expect(JSON.stringify(entry)).not.toContain('Fixed');
  });

  it('never lets an answerer reply to their own ticket, but allows close and reopen', async () => {
    signInAs('sysadmin');
    const own = await helpdesk.create(draft());
    const error = await reject(helpdesk.reply(own.id, { body: 'Me again' }));
    expect(error).toBeInstanceOf(ForbiddenError);
    expect((error as ForbiddenError).reason).toBe('self_action');
    expect((await helpdesk.close(own.id)).status).toBe('closed');
    expect((await helpdesk.reopen(own.id)).status).toBe('open');
  });

  it('rejects invalid transitions with the invalidTransition key', async () => {
    signInAs('sysadmin');
    for (const call of [
      () => helpdesk.reply('tk-officer-export', { body: 'x' }),
      () => helpdesk.close('tk-officer-export'),
      () => helpdesk.reopen('tk-parent-link'),
    ]) {
      const error = await reject(call());
      expect(error).toBeInstanceOf(ConflictError);
      expect((error as ConflictError).reasonKey).toBe('helpdeskDb.errors.invalidTransition');
    }
  });

  it('closes by staff with a notification and reopens by the requester for the answerers', async () => {
    signInAs('sysadmin');
    expect((await helpdesk.close('tk-treasurer-event')).status).toBe('closed');
    const [closed] = notificationsOf('u-treasurer').filter(
      (n) => n.link?.entityId === 'tk-treasurer-event',
    );
    expect(closed?.title).toEqual({ kind: 'key', key: 'helpdeskDb.notifications.closed.title' });

    signInAs('chapter_treasurer');
    expect((await helpdesk.reopen('tk-treasurer-event')).status).toBe('open');
    const [reopened] = notificationsOf('u-admin').filter(
      (n) => n.link?.entityId === 'tk-treasurer-event',
    );
    expect(reopened?.title).toEqual({
      kind: 'key',
      key: 'helpdeskDb.notifications.reopened.title',
    });
    expect(auditEntries('helpdesk.ticket_closed', 'tk-treasurer-event')).toHaveLength(1);
    expect(auditEntries('helpdesk.ticket_reopened', 'tk-treasurer-event')).toHaveLength(1);
  });

  it('refuses a reopen over the cap, and checks the state first', async () => {
    signInAs('chapter_secretary'); // u-officer owns the closed tk-officer-export
    for (let i = 0; i < 5; i += 1) await helpdesk.create(draft({ subject: `T${i}` }));
    const error = await reject(helpdesk.reopen('tk-officer-export'));
    expect(error).toBeInstanceOf(ValidationError);
    expect((error as ValidationError).formErrorKey).toBe('helpdeskDb.errors.tooManyOpen');
    // an open ticket is a state error even at the cap
    const [open] = (await helpdesk.list({ scope: 'mine', status: 'open' })).slice(-1);
    const stateError = await reject(helpdesk.reopen(open?.id ?? ''));
    expect((stateError as ConflictError).reasonKey).toBe('helpdeskDb.errors.invalidTransition');
    // closing one frees a place
    await helpdesk.close(open?.id ?? '');
    expect((await helpdesk.reopen('tk-officer-export')).status).toBe('open');
  });

  it('holds a thread at 50 messages', async () => {
    signInAs('active_member');
    for (let i = 0; i < 48; i += 1) await helpdesk.reply('tk-member-login', { body: `m${i}` });
    expect((await helpdesk.get('tk-member-login')).messageCount).toBe(50);
    const error = await reject(helpdesk.reply('tk-member-login', { body: 'one more' }));
    expect(error).toBeInstanceOf(ConflictError);
    expect((error as ConflictError).reasonKey).toBe('helpdeskDb.errors.threadFull');
  });
});

describe('staff reads are audited', () => {
  it('writes helpdesk.ticket_viewed with ids only for another person ticket, none for the owner', async () => {
    signInAs('active_member');
    await helpdesk.get('tk-member-login');
    expect(auditEntries('helpdesk.ticket_viewed')).toHaveLength(0);

    signInAs('sysadmin');
    const view = await helpdesk.get('tk-parent-link');
    expect(view.requester.displayName.en).not.toBe('');
    const entries = auditEntries('helpdesk.ticket_viewed', 'tk-parent-link');
    expect(entries).toHaveLength(1);
    expect(entries[0]?.metadata).toEqual({
      category: 'data',
      messageCount: 1,
      requesterId: 'u-parent',
    });
    // lists and counts are not audited
    await helpdesk.list({ scope: 'queue' });
    await helpdesk.queueCounts();
    expect(auditEntries('helpdesk.ticket_viewed')).toHaveLength(1);
  });

  it('does not audit an answerer reading their own ticket', async () => {
    signInAs('sysadmin');
    const own = await helpdesk.create(draft());
    await helpdesk.get(own.id);
    expect(auditEntries('helpdesk.ticket_viewed')).toHaveLength(0);
  });
});
