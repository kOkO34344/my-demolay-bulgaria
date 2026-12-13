import { describe, expect, it } from 'vitest';

import {
  DEFAULT_MEMBER_URL_STATE,
  MEMBERS_PAGE_SIZE,
  hasActiveMemberFilters,
  parseMemberQuery,
  serializeMemberQuery,
  toMemberListQuery,
} from './memberQuery';

describe('member URL state', () => {
  it('parses an empty URL to the defaults', () => {
    expect(parseMemberQuery(new URLSearchParams())).toEqual(DEFAULT_MEMBER_URL_STATE);
  });

  it('round-trips every parameter', () => {
    const state = {
      q: 'Simeon',
      status: 'suspended',
      role: 'ch_sec',
      memberType: 'active',
      chapter: 'ch-2',
      page: 2,
      member: 'u-s10',
    } as const;
    const params = serializeMemberQuery(state);
    expect(params.toString()).toBe(
      'q=Simeon&status=suspended&role=ch_sec&memberType=active&chapter=ch-2&page=2&member=u-s10',
    );
    expect(parseMemberQuery(params)).toEqual(state);
  });

  it('leaves defaults out of the URL', () => {
    expect(serializeMemberQuery(DEFAULT_MEMBER_URL_STATE).toString()).toBe('');
    expect(serializeMemberQuery({ ...DEFAULT_MEMBER_URL_STATE, page: 1 }).toString()).toBe('');
  });

  it('ignores unknown or malformed values', () => {
    const state = parseMemberQuery(
      new URLSearchParams('status=banned&role=king&memberType=x&page=-3&member= '),
    );
    expect(state).toEqual(DEFAULT_MEMBER_URL_STATE);
    expect(parseMemberQuery(new URLSearchParams('page=abc')).page).toBe(1);
  });

  it('builds the repository query with the page size of 25', () => {
    expect(toMemberListQuery(DEFAULT_MEMBER_URL_STATE)).toEqual({
      page: 1,
      pageSize: MEMBERS_PAGE_SIZE,
    });
    expect(MEMBERS_PAGE_SIZE).toBe(25);
    expect(
      toMemberListQuery({
        ...DEFAULT_MEMBER_URL_STATE,
        q: 'x',
        status: 'pending',
        chapter: 'ch-1',
        member: 'u-s11',
      }),
    ).toEqual({ page: 1, pageSize: 25, search: 'x', status: 'pending', chapterId: 'ch-1' });
  });

  it('reports active filters (the open drawer is not a filter)', () => {
    expect(hasActiveMemberFilters(DEFAULT_MEMBER_URL_STATE)).toBe(false);
    expect(hasActiveMemberFilters({ ...DEFAULT_MEMBER_URL_STATE, member: 'u-s10' })).toBe(false);
    expect(hasActiveMemberFilters({ ...DEFAULT_MEMBER_URL_STATE, role: 'ch_sec' })).toBe(true);
  });
});
