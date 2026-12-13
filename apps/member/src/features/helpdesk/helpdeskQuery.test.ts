import { describe, expect, it } from 'vitest';

import {
  defaultHelpdeskState,
  hasActiveHelpdeskFilters,
  parseHelpdeskQuery,
  serializeHelpdeskQuery,
  toQueueQuery,
} from './helpdeskQuery';

describe('helpdeskQuery', () => {
  it('parses defaults per scope', () => {
    expect(parseHelpdeskQuery(new URLSearchParams(), 'mine')).toEqual(defaultHelpdeskState('mine'));
    expect(parseHelpdeskQuery(new URLSearchParams(), 'queue').status).toBe('open');
  });

  it('reads the ticket, status, category and text of the queue', () => {
    const state = parseHelpdeskQuery(
      new URLSearchParams(
        'ticket=tk-1&status=all&category=event&q=%D1%82%D0%B5%D0%BB%D0%B5%D1%84%D0%BE%D0%BD',
      ),
      'queue',
    );
    expect(state).toEqual({ ticket: 'tk-1', status: 'all', category: 'event', q: 'телефон' });
  });

  it('ignores unknown values and queue-only filters on the own list', () => {
    const state = parseHelpdeskQuery(
      new URLSearchParams('status=bogus&category=event&q=x'),
      'mine',
    );
    expect(state).toEqual(defaultHelpdeskState('mine'));
  });

  it('leaves defaults out and round-trips', () => {
    expect(serializeHelpdeskQuery(defaultHelpdeskState('queue'), 'queue').toString()).toBe('');
    const state = { ticket: 'tk-2', status: 'all', category: 'data', q: 'phone' } as const;
    const text = serializeHelpdeskQuery(state, 'queue').toString();
    expect(parseHelpdeskQuery(new URLSearchParams(text), 'queue')).toEqual(state);
    expect(
      serializeHelpdeskQuery(
        { ...defaultHelpdeskState('mine'), status: 'open' },
        'mine',
      ).toString(),
    ).toBe('status=open');
  });

  it('knows when filters are active and builds the queue query', () => {
    expect(hasActiveHelpdeskFilters(defaultHelpdeskState('queue'), 'queue')).toBe(false);
    expect(
      hasActiveHelpdeskFilters({ ...defaultHelpdeskState('queue'), status: 'all' }, 'queue'),
    ).toBe(true);
    expect(toQueueQuery({ ticket: 'x', status: 'open', category: 'all', q: '' })).toEqual({
      scope: 'queue',
      status: 'open',
    });
  });
});
