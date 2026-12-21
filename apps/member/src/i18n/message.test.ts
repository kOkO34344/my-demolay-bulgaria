import type { TFunction } from 'i18next';
import { describe, expect, it } from 'vitest';

import type { LocalizedMessage } from '@/domain/types/common';

import { formatMessage, resolveParam } from './message';

const t = ((key: string, params?: Record<string, unknown>) =>
  `${key}:${JSON.stringify(params ?? {})}`) as unknown as TFunction;

describe('resolveParam', () => {
  it('resolves strings, numbers and localized text', () => {
    expect(resolveParam('x', 'en')).toBe('x');
    expect(resolveParam(3, 'en')).toBe(3);
    expect(resolveParam({ en: 'Hello', bg: 'Здравей' }, 'bg')).toBe('Здравей');
  });

  it('is null-safe: null and undefined become an empty string, booleans their word', () => {
    expect(resolveParam(null, 'en')).toBe('');
    expect(resolveParam(undefined, 'bg')).toBe('');
    expect(resolveParam(true, 'en')).toBe('true');
    expect(resolveParam(false, 'en')).toBe('false');
  });
});

describe('formatMessage with database params', () => {
  it('does not throw for null or boolean params', () => {
    const message = {
      kind: 'key',
      key: 'notifications.x',
      params: { name: null, flag: true, count: 2, who: { en: 'A', bg: 'Б' } },
    } as unknown as LocalizedMessage;
    expect(formatMessage(message, t, 'bg')).toBe(
      'notifications.x:{"name":"","flag":"true","count":2,"who":"Б"}',
    );
  });

  it('renders literal text in the active language and nothing for a missing message', () => {
    expect(formatMessage({ kind: 'text', text: { en: 'Hi', bg: 'Здрасти' } }, t, 'en')).toBe('Hi');
    expect(formatMessage(null, t, 'en')).toBe('');
  });
});
