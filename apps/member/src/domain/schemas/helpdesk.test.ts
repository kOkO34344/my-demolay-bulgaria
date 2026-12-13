import { describe, expect, it } from 'vitest';

import {
  TICKET_BODY_MAX,
  TICKET_SUBJECT_MAX,
  ticketCreateSchema,
  ticketReplySchema,
} from './helpdesk';

const valid = { category: 'account', subject: '  Cannot sign in  ', body: ' Help please ' };

describe('ticket schemas', () => {
  it('trims the text', () => {
    expect(ticketCreateSchema.parse(valid)).toEqual({
      category: 'account',
      subject: 'Cannot sign in',
      body: 'Help please',
    });
    expect(ticketReplySchema.parse({ body: ' ok ' })).toEqual({ body: 'ok' });
  });

  it('reports i18n keys for missing and overlong values', () => {
    const empty = ticketCreateSchema.safeParse({ category: 'nope', subject: ' ', body: '' });
    expect(empty.success).toBe(false);
    const messages = empty.error?.issues.map((i) => `${i.path.join('.')}:${i.message}`) ?? [];
    expect(messages).toContain('category:validation.selectOption');
    expect(messages).toContain('subject:validation.required');
    expect(messages).toContain('body:validation.required');

    expect(
      ticketCreateSchema.safeParse({ ...valid, subject: 'x'.repeat(TICKET_SUBJECT_MAX) }).success,
    ).toBe(true);
    expect(
      ticketCreateSchema.safeParse({ ...valid, subject: 'x'.repeat(TICKET_SUBJECT_MAX + 1) })
        .success,
    ).toBe(false);
    expect(ticketReplySchema.safeParse({ body: 'x'.repeat(TICKET_BODY_MAX) }).success).toBe(true);
    expect(ticketReplySchema.safeParse({ body: 'x'.repeat(TICKET_BODY_MAX + 1) }).success).toBe(
      false,
    );
  });
});
