import { describe, expect, it } from 'vitest';

import { TICKET_STATUSES, type TicketAction, type TicketSide, type TicketStatus } from '@/domain';

import {
  OPEN_TICKET_CAP,
  MAX_TICKET_MESSAGES,
  countsTowardCap,
  isOwnTicketReplyBlocked,
  nextTicketStatus,
  ticketSide,
} from './helpdesk';

type Cell = TicketStatus | null;

describe('nextTicketStatus', () => {
  const table: Array<[TicketAction, TicketSide, Record<TicketStatus, Cell>]> = [
    ['reply', 'requester', { open: 'open', answered: 'open', closed: null }],
    ['reply', 'staff', { open: 'answered', answered: 'answered', closed: null }],
    ['close', 'requester', { open: 'closed', answered: 'closed', closed: null }],
    ['close', 'staff', { open: 'closed', answered: 'closed', closed: null }],
    ['reopen', 'requester', { open: null, answered: null, closed: 'open' }],
    ['reopen', 'staff', { open: null, answered: null, closed: 'open' }],
  ];

  for (const [action, side, expected] of table) {
    for (const status of TICKET_STATUSES) {
      it(`${action} by ${side} on ${status} gives ${String(expected[status])}`, () => {
        expect(nextTicketStatus(status, action, side)).toBe(expected[status]);
      });
    }
  }
});

describe('ticketSide', () => {
  const ticket = { requesterId: 'u-member' };
  it('is the requester for the owner, even when the owner answers tickets', () => {
    expect(ticketSide('u-member', ticket, false)).toBe('requester');
    expect(ticketSide('u-member', ticket, true)).toBe('requester');
  });
  it('is staff for another answerer and null for a plain member', () => {
    expect(ticketSide('u-admin', ticket, true)).toBe('staff');
    expect(ticketSide('u-other', ticket, false)).toBeNull();
  });
});

describe('own tickets and the cap', () => {
  it('blocks replies only for an answerer on their own ticket', () => {
    const ticket = { requesterId: 'u-admin' };
    expect(isOwnTicketReplyBlocked('u-admin', ticket, true)).toBe(true);
    expect(isOwnTicketReplyBlocked('u-admin', ticket, false)).toBe(false);
    expect(isOwnTicketReplyBlocked('u-other', ticket, true)).toBe(false);
  });

  it('counts open and answered tickets toward the cap', () => {
    expect(countsTowardCap('open')).toBe(true);
    expect(countsTowardCap('answered')).toBe(true);
    expect(countsTowardCap('closed')).toBe(false);
    expect(OPEN_TICKET_CAP).toBe(5);
    expect(MAX_TICKET_MESSAGES).toBe(50);
  });
});
