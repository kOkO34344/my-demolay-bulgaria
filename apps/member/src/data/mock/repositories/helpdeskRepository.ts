import { can } from '@/auth/policy';
import { ConflictError, ForbiddenError, NotFoundError, ValidationError } from '@/data/errors';
import type { HelpdeskRepository } from '@/data/repositories';
import { appendAudit, db, mockCall, requireSubject, type TicketRecord } from '@/data/store';
import type {
  AuditAction,
  ID,
  Subject,
  TicketAction,
  TicketMessage,
  TicketSide,
  TicketSummary,
  TicketView,
} from '@/domain';
import { ticketCreateSchema, ticketReplySchema } from '@/domain/schemas';
import {
  MAX_TICKET_MESSAGES,
  OPEN_TICKET_CAP,
  countsTowardCap,
  nextTicketStatus,
  ticketSide,
} from '@/domain/rules';
import { clock } from '@/lib/clock';
import { createId } from '@/lib/ids';
import { paths } from '@/lib/routes';

import { matchesSearch, msg, personRef, validateInput } from '../helpers';
import { notifyUsers } from '../services/notify';
import { mockEuropeCoordinatorEmail } from '../services/settings';
import { activeUsersWhere } from '../services/subjects';

/**
 * Helpdesk — emulated FastAPI endpoints. The contract that the SQL of M2b.6 implements.
 *
 * Order of checks, as in the other repositories: identity, validation, visibility, permission,
 * state. A ticket the caller may not read is NotFoundError (never forbidden). Every command is
 * audited with ids, category and message count only, and notifies the other party with a generic
 * text and NO params: ticket text must not reach notifications or the e-mail outbox.
 */

const canAnswer = (subject: Subject): boolean => can(subject, 'helpdesk.answer');

function messagesOf(ticketId: ID): TicketMessage[] {
  return db
    .find('ticketMessages', (m) => m.ticketId === ticketId)
    .sort((a, b) => a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id));
}

function toSummary(ticket: TicketRecord, messages: TicketMessage[]): TicketSummary {
  const { requesterId, ...rest } = ticket;
  const last = messages[messages.length - 1];
  return {
    ...rest,
    requester: { ...personRef(requesterId), avatarUrl: null },
    messageCount: messages.length,
    lastSide: last?.side ?? 'requester',
  };
}

function toView(ticket: TicketRecord): TicketView {
  const messages = messagesOf(ticket.id);
  return { ...toSummary(ticket, messages), messages };
}

/** The ticket, or NotFoundError unless the caller is its requester or an answerer. */
function visibleTicket(subject: Subject, ticketId: ID): { ticket: TicketRecord; side: TicketSide } {
  const ticket = db.get('tickets', ticketId);
  const side = ticket ? ticketSide(subject.userId, ticket, canAnswer(subject)) : null;
  if (!ticket || !side) throw new NotFoundError('ticket', ticketId);
  return { ticket, side };
}

function openTicketsOf(userId: ID): number {
  return db.count('tickets', (t) => t.requesterId === userId && countsTowardCap(t.status));
}

function auditTicket(
  subject: Subject,
  action: AuditAction,
  summaryKey: string,
  ticket: TicketRecord,
  extra: Record<string, string | number> = {},
): void {
  appendAudit(subject, {
    action,
    entityType: 'ticket',
    entityId: ticket.id,
    chapterId: ticket.chapterId,
    summary: msg(`helpdeskDb.audit.${summaryKey}`),
    metadata: {
      category: ticket.category,
      messageCount: db.count('ticketMessages', (m) => m.ticketId === ticket.id),
      ...extra,
    },
  });
}

type NotificationKind = 'newTicket' | 'staffReplied' | 'requesterReplied' | 'closed' | 'reopened';

/** Generic text, no params, and a link that opens the ticket. */
function notifyTicket(
  recipients: readonly ID[],
  kind: NotificationKind,
  ticket: TicketRecord,
  actorId: ID,
  toQueue: boolean,
): void {
  notifyUsers(recipients, {
    category: 'system',
    title: msg(`helpdeskDb.notifications.${kind}.title`),
    body: msg(`helpdeskDb.notifications.${kind}.body`),
    link: {
      to: toQueue
        ? paths.helpdeskQueue({ ticket: ticket.id })
        : paths.helpdesk({ ticket: ticket.id }),
      entityType: 'ticket',
      entityId: ticket.id,
    },
    actorId,
  });
}

const answerers = (): ID[] => activeUsersWhere(canAnswer);

function appendMessage(
  ticket: TicketRecord,
  subject: Subject,
  side: TicketSide,
  body: string,
): void {
  db.upsert('ticketMessages', {
    id: createId('tkm'),
    ticketId: ticket.id,
    authorId: subject.userId,
    side,
    body,
    createdAt: clock.nowIso(),
  });
}

function assertThreadNotFull(ticketId: ID): void {
  if (db.count('ticketMessages', (m) => m.ticketId === ticketId) >= MAX_TICKET_MESSAGES) {
    throw new ConflictError('helpdeskDb.errors.threadFull');
  }
}

function tooManyOpen(): ValidationError {
  return new ValidationError({}, 'helpdeskDb.errors.tooManyOpen');
}

/** Close and reopen share everything but the transition and the notification. */
function changeState(ticketId: ID, action: 'close' | 'reopen'): TicketView {
  const subject = requireSubject();
  const { ticket, side } = visibleTicket(subject, ticketId);
  const next = nextTicketStatus(ticket.status, action satisfies TicketAction, side);
  if (!next) throw new ConflictError('helpdeskDb.errors.invalidTransition');
  if (action === 'reopen' && openTicketsOf(ticket.requesterId) >= OPEN_TICKET_CAP)
    throw tooManyOpen();

  const now = clock.nowIso();
  const updated: TicketRecord = {
    ...ticket,
    status: next,
    updatedAt: now,
    closedAt: action === 'close' ? now : null,
  };
  db.transaction(() => {
    db.upsert('tickets', updated);
    auditTicket(
      subject,
      action === 'close' ? 'helpdesk.ticket_closed' : 'helpdesk.ticket_reopened',
      action === 'close' ? 'closed' : 'reopened',
      updated,
    );
    if (action === 'close') {
      if (side === 'staff')
        notifyTicket([ticket.requesterId], 'closed', updated, subject.userId, false);
    } else if (side === 'requester') {
      notifyTicket(answerers(), 'reopened', updated, subject.userId, true);
    } else {
      notifyTicket([ticket.requesterId], 'reopened', updated, subject.userId, false);
    }
  });
  return toView(updated);
}

export function createMockHelpdeskRepository(): HelpdeskRepository {
  return {
    list: (query) =>
      mockCall((): TicketSummary[] => {
        const subject = requireSubject();
        if (query.scope === 'queue' && !canAnswer(subject)) {
          throw new ForbiddenError('permission_denied', 'helpdesk.answer');
        }
        const status = query.status ?? 'all';
        const category = query.category ?? 'all';
        const rows = db
          .find('tickets', (t) => {
            if (query.scope === 'mine' && t.requesterId !== subject.userId) return false;
            if (status !== 'all' && t.status !== status) return false;
            if (category !== 'all' && t.category !== category) return false;
            if (!query.search?.trim()) return true;
            return matchesSearch(query.search, t.subject, ...messagesOf(t.id).map((m) => m.body));
          })
          .map((t) => toSummary(t, messagesOf(t.id)));
        // The queue shows the longest-waiting open ticket first; everything else is newest first.
        rows.sort((a, b) => {
          if (query.scope === 'queue') {
            const aWaiting = a.status === 'open';
            const bWaiting = b.status === 'open';
            if (aWaiting !== bWaiting) return aWaiting ? -1 : 1;
            if (aWaiting) return a.updatedAt.localeCompare(b.updatedAt) || a.id.localeCompare(b.id);
          }
          return b.updatedAt.localeCompare(a.updatedAt) || a.id.localeCompare(b.id);
        });
        const offset = Math.max(0, query.offset ?? 0);
        return query.limit === undefined
          ? rows.slice(offset)
          : rows.slice(offset, offset + query.limit);
      }),

    get: (ticketId) =>
      mockCall((): TicketView => {
        const subject = requireSubject();
        const { ticket, side } = visibleTicket(subject, ticketId);
        if (side === 'staff') {
          // Reading another person's thread, name and chapter is audited (ids only).
          db.transaction(() => {
            auditTicket(subject, 'helpdesk.ticket_viewed', 'viewed', ticket, {
              requesterId: ticket.requesterId,
            });
          });
        }
        return toView(ticket);
      }),

    create: (input) =>
      mockCall((): TicketView => {
        const subject = requireSubject();
        const data = validateInput(ticketCreateSchema, input);
        if (!can(subject, 'helpdesk.create')) {
          throw new ForbiddenError('permission_denied', 'helpdesk.create');
        }
        if (openTicketsOf(subject.userId) >= OPEN_TICKET_CAP) throw tooManyOpen();

        const now = clock.nowIso();
        const ticket: TicketRecord = {
          id: createId('tk'),
          category: data.category,
          subject: data.subject,
          status: 'open',
          requesterId: subject.userId,
          chapterId: db.get('members', subject.userId)?.chapterId ?? null,
          createdAt: now,
          updatedAt: now,
          closedAt: null,
        };
        db.transaction(() => {
          db.upsert('tickets', ticket);
          appendMessage(ticket, subject, 'requester', data.body);
          auditTicket(subject, 'helpdesk.ticket_created', 'created', ticket);
          notifyTicket(answerers(), 'newTicket', ticket, subject.userId, true);
        });
        return toView(ticket);
      }),

    reply: (ticketId, input) =>
      mockCall((): TicketView => {
        const subject = requireSubject();
        const data = validateInput(ticketReplySchema, input);
        const { ticket, side } = visibleTicket(subject, ticketId);
        if (side === 'requester' && canAnswer(subject)) throw new ForbiddenError('self_action');
        const next = nextTicketStatus(ticket.status, 'reply', side);
        if (!next) throw new ConflictError('helpdeskDb.errors.invalidTransition');
        assertThreadNotFull(ticket.id);

        const updated: TicketRecord = { ...ticket, status: next, updatedAt: clock.nowIso() };
        db.transaction(() => {
          db.upsert('tickets', updated);
          appendMessage(updated, subject, side, data.body);
          auditTicket(subject, 'helpdesk.ticket_replied', 'replied', updated);
          if (side === 'staff') {
            notifyTicket([ticket.requesterId], 'staffReplied', updated, subject.userId, false);
          } else {
            notifyTicket(answerers(), 'requesterReplied', updated, subject.userId, true);
          }
        });
        return toView(updated);
      }),

    close: (ticketId) => mockCall(() => changeState(ticketId, 'close')),

    reopen: (ticketId) => mockCall(() => changeState(ticketId, 'reopen')),

    queueCounts: () =>
      mockCall(() => {
        const subject = requireSubject();
        if (!canAnswer(subject)) throw new ForbiddenError('permission_denied', 'helpdesk.answer');
        return {
          open: db.count('tickets', (t) => t.status === 'open'),
          answered: db.count('tickets', (t) => t.status === 'answered'),
        };
      }),

    europeCoordinatorEmail: () =>
      mockCall(() => {
        requireSubject();
        return mockEuropeCoordinatorEmail();
      }),
  };
}
