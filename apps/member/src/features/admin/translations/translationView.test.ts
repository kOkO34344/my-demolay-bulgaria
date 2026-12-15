import { describe, expect, it } from 'vitest';

import {
  canOfferReview,
  DEFAULT_TRANSLATION_URL_STATE,
  fieldsFor,
  hasActiveTranslationFilters,
  limitFor,
  parseTaskKey,
  parseTaskQuery,
  serializeTaskQuery,
  taskKey,
  toTranslationQuery,
} from './translationView';

describe('translationView', () => {
  it('limits per field', () => {
    expect(limitFor('announcement', 'title')).toBe(160);
    expect(limitFor('announcement', 'summary')).toBe(300);
    expect(limitFor('announcement', 'body')).toBe(20000);
    expect(limitFor('event', 'description')).toBe(20000);
    expect(limitFor('resource', 'description')).toBe(5000);
    expect(limitFor('resource', 'title')).toBe(160);
  });

  it('lists the fields of each type', () => {
    expect(fieldsFor('announcement')).toEqual(['title', 'summary', 'body']);
    expect(fieldsFor('event')).toEqual(['title', 'summary', 'description']);
    expect(fieldsFor('resource')).toEqual(['title', 'description']);
  });

  it('builds and reads task keys', () => {
    expect(taskKey('event', 'ev-1')).toBe('event:ev-1');
    expect(parseTaskKey('event:ev-1')).toEqual({ entityType: 'event', entityId: 'ev-1' });
    expect(parseTaskKey('event:a:b')).toEqual({ entityType: 'event', entityId: 'a:b' });
    expect(parseTaskKey('nope:1')).toBeNull();
    expect(parseTaskKey('event:')).toBeNull();
    expect(parseTaskKey(null)).toBeNull();
  });

  it('reads the URL with defaults and ignores unknown values', () => {
    expect(parseTaskQuery(new URLSearchParams())).toEqual(DEFAULT_TRANSLATION_URL_STATE);
    const state = parseTaskQuery(
      new URLSearchParams('state=missing&type=event&locale=bg&q= hi &page=3&task=resource:r1'),
    );
    expect(state).toEqual({
      state: 'missing',
      type: 'event',
      locale: 'bg',
      q: 'hi',
      page: 3,
      task: { entityType: 'resource', entityId: 'r1' },
    });
    expect(parseTaskQuery(new URLSearchParams('state=x&type=y&locale=z&page=-2'))).toEqual(
      DEFAULT_TRANSLATION_URL_STATE,
    );
  });

  it('round-trips the URL state and leaves defaults out', () => {
    expect(serializeTaskQuery(DEFAULT_TRANSLATION_URL_STATE).toString()).toBe('');
    const state = parseTaskQuery(new URLSearchParams('state=all&type=event&page=2&task=event:e1'));
    expect(parseTaskQuery(serializeTaskQuery(state))).toEqual(state);
  });

  it('maps the URL state to the repository query', () => {
    expect(toTranslationQuery(DEFAULT_TRANSLATION_URL_STATE)).toEqual({ limit: 25, offset: 0 });
    expect(
      toTranslationQuery({
        ...DEFAULT_TRANSLATION_URL_STATE,
        state: 'all',
        type: 'event',
        locale: 'bg',
        q: 'x',
        page: 3,
      }),
    ).toEqual({
      limit: 25,
      offset: 50,
      state: 'all',
      entityType: 'event',
      locale: 'bg',
      search: 'x',
    });
  });

  it('detects active filters', () => {
    expect(hasActiveTranslationFilters(DEFAULT_TRANSLATION_URL_STATE)).toBe(false);
    expect(hasActiveTranslationFilters({ ...DEFAULT_TRANSLATION_URL_STATE, q: 'a' })).toBe(true);
    expect(hasActiveTranslationFilters({ ...DEFAULT_TRANSLATION_URL_STATE, state: 'all' })).toBe(
      true,
    );
  });

  it('offers review only for a language that awaits it, and not to its last editor', () => {
    expect(canOfferReview('needs_review', false, false)).toBe(true);
    expect(canOfferReview('needs_review', true, false)).toBe(false);
    expect(canOfferReview('needs_review', true, true)).toBe(true);
    expect(canOfferReview('missing', false, true)).toBe(false);
    expect(canOfferReview('reviewed', false, true)).toBe(false);
  });
});
