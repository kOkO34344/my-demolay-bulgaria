import { describe, expect, it } from 'vitest';

import {
  DEFAULT_ADMIN_CONTENT_STATE,
  DEFAULT_ADMIN_EVENTS_STATE,
  DEFAULT_ADMIN_MEMBERS_STATE,
  hasAdminContentFilters,
  hasAdminEventsFilters,
  hasAdminMembersFilters,
  parseAdminContent,
  parseAdminEvents,
  parseAdminMembers,
  serializeAdminContent,
  serializeAdminEvents,
  serializeAdminMembers,
  toAdminContentQuery,
  toAdminEventsQuery,
  toAdminMembersQuery,
} from './listQuery';

const params = (query: string) => new URLSearchParams(query);

describe('members list state', () => {
  it('defaults when the URL is empty and ignores unknown values', () => {
    expect(parseAdminMembers(params(''))).toEqual(DEFAULT_ADMIN_MEMBERS_STATE);
    expect(parseAdminMembers(params('status=nope&memberType=x&page=-3'))).toEqual(
      DEFAULT_ADMIN_MEMBERS_STATE,
    );
  });

  it('round-trips and leaves defaults out of the URL', () => {
    const state = parseAdminMembers(params('q=%20ivan%20&status=pending&chapter=ch-4&page=2'));
    expect(state).toMatchObject({ q: 'ivan', status: 'pending', chapter: 'ch-4', page: 2 });
    expect(serializeAdminMembers(state).toString()).toBe(
      'q=ivan&status=pending&chapter=ch-4&page=2',
    );
    expect(serializeAdminMembers(DEFAULT_ADMIN_MEMBERS_STATE).toString()).toBe('');
  });

  it('builds the repository query with page size 25', () => {
    expect(toAdminMembersQuery(DEFAULT_ADMIN_MEMBERS_STATE)).toEqual({ page: 1, pageSize: 25 });
    expect(
      toAdminMembersQuery({
        ...DEFAULT_ADMIN_MEMBERS_STATE,
        chapter: 'ch-4',
        status: 'active',
        q: 'a',
      }),
    ).toEqual({ page: 1, pageSize: 25, chapterId: 'ch-4', status: 'active', search: 'a' });
    expect(hasAdminMembersFilters(DEFAULT_ADMIN_MEMBERS_STATE)).toBe(false);
    expect(hasAdminMembersFilters({ ...DEFAULT_ADMIN_MEMBERS_STATE, q: 'a' })).toBe(true);
  });
});

describe('content list state', () => {
  it('parses, serializes and maps to the managed query', () => {
    const state = parseAdminContent(params('status=draft&scope=national&chapter=ch-2&q=camp'));
    expect(state).toEqual({ q: 'camp', status: 'draft', scope: 'national', chapter: 'ch-2' });
    expect(serializeAdminContent(state).toString()).toBe(
      'q=camp&status=draft&scope=national&chapter=ch-2',
    );
    expect(toAdminContentQuery(state)).toEqual({
      status: 'draft',
      scope: 'national',
      chapterId: 'ch-2',
      search: 'camp',
    });
    expect(parseAdminContent(params('status=bogus'))).toEqual(DEFAULT_ADMIN_CONTENT_STATE);
    expect(hasAdminContentFilters(DEFAULT_ADMIN_CONTENT_STATE)).toBe(false);
    expect(hasAdminContentFilters(state)).toBe(true);
  });
});

describe('events list state', () => {
  it('defaults to all dates and always asks for unpublished events', () => {
    expect(parseAdminEvents(params(''))).toEqual(DEFAULT_ADMIN_EVENTS_STATE);
    expect(toAdminEventsQuery(DEFAULT_ADMIN_EVENTS_STATE)).toEqual({
      when: 'all',
      includeUnpublished: true,
      status: 'all',
    });
  });

  it('round-trips when, status and chapter', () => {
    const state = parseAdminEvents(params('when=past&status=cancelled&chapter=ch-3&q=x'));
    expect(state).toEqual({ q: 'x', when: 'past', status: 'cancelled', chapter: 'ch-3' });
    expect(serializeAdminEvents(state).toString()).toBe(
      'q=x&when=past&status=cancelled&chapter=ch-3',
    );
    expect(toAdminEventsQuery(state)).toMatchObject({ when: 'past', chapterId: 'ch-3' });
    expect(parseAdminEvents(params('when=sometime')).when).toBe('all');
    expect(hasAdminEventsFilters(state)).toBe(true);
    expect(hasAdminEventsFilters(DEFAULT_ADMIN_EVENTS_STATE)).toBe(false);
  });
});
