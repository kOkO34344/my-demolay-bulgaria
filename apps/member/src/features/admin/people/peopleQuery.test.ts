import { describe, expect, it } from 'vitest';

import {
  DEFAULT_PEOPLE_URL_STATE,
  PEOPLE_PAGE_SIZE,
  hasActivePeopleFilters,
  parsePeopleQuery,
  serializePeopleQuery,
  toPersonQuery,
} from './peopleQuery';

describe('peopleQuery', () => {
  it('parses an empty URL to the defaults', () => {
    expect(parsePeopleQuery(new URLSearchParams())).toEqual(DEFAULT_PEOPLE_URL_STATE);
  });

  it('round-trips every parameter', () => {
    const state = {
      q: 'asen',
      chapter: 'ch-2',
      type: 'advisor' as const,
      claim: 'invited' as const,
      wave: 2 as const,
      view: 'noEmail' as const,
      page: 3,
      person: 'p-1',
    };
    expect(parsePeopleQuery(serializePeopleQuery(state))).toEqual(state);
  });

  it('ignores unknown values instead of passing them on', () => {
    const parsed = parsePeopleQuery(new URLSearchParams('type=x&claim=y&wave=9&page=-2&view=z'));
    expect(parsed).toEqual(DEFAULT_PEOPLE_URL_STATE);
  });

  it('keeps the default URL clean and builds a query with the page size', () => {
    expect(serializePeopleQuery(DEFAULT_PEOPLE_URL_STATE).toString()).toBe('');
    expect(hasActivePeopleFilters(DEFAULT_PEOPLE_URL_STATE)).toBe(false);
    const query = toPersonQuery({ ...DEFAULT_PEOPLE_URL_STATE, wave: 'none', view: 'noEmail' });
    expect(query).toEqual({ page: 1, pageSize: PEOPLE_PAGE_SIZE, wave: 'none', noEmail: true });
  });
});
