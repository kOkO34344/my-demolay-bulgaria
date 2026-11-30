import { afterEach, describe, expect, it, vi } from 'vitest';

import {
  initMonitoring,
  isEuDsn,
  isMonitoringActive,
  parseTracesSampleRate,
  redactText,
  scrubBreadcrumb,
  scrubEvent,
  scrubUrl,
} from './monitoring';

describe('isEuDsn', () => {
  it('accepts only EU ingest hosts', () => {
    expect(isEuDsn('https://abc@o1.ingest.de.sentry.io/42')).toBe(true);
    expect(isEuDsn('https://abc@o1.ingest.us.sentry.io/42')).toBe(false);
    expect(isEuDsn('https://abc@o1.ingest.sentry.io/42')).toBe(false);
    expect(isEuDsn('https://abc@evil.example/42')).toBe(false);
    expect(isEuDsn('not a url')).toBe(false);
  });
});

describe('scrubUrl', () => {
  it('strips query, fragment and invite token', () => {
    expect(scrubUrl('https://app.test/members?q=ivan#top')).toBe('https://app.test/members');
    expect(scrubUrl('/invite/abc123?x=1')).toBe('/invite/[token]');
    expect(scrubUrl('https://app.test/invite/abc123/accept')).toBe(
      'https://app.test/invite/[token]/accept',
    );
  });
});

describe('redactText', () => {
  it('redacts emails and phone numbers', () => {
    expect(redactText('mail ivan.p@example.bg now')).toBe('mail [email] now');
    expect(redactText('call +359 88 123 4567 now')).toBe('call [phone] now');
    expect(redactText('plain text 2026')).toBe('plain text 2026');
  });
});

describe('scrubBreadcrumb', () => {
  it('drops console breadcrumbs', () => {
    expect(scrubBreadcrumb({ category: 'console', message: 'x' })).toBeNull();
  });
  it('scrubs urls and messages', () => {
    const out = scrubBreadcrumb({
      category: 'navigation',
      message: 'to a@b.co',
      data: { from: '/a?x=1', to: '/invite/tok123' },
    });
    expect(out?.message).toBe('to [email]');
    expect(out?.data).toEqual({ from: '/a', to: '/invite/[token]' });
  });
});

describe('scrubEvent', () => {
  it('keeps only an opaque user id and cleans request and messages', () => {
    const out = scrubEvent({
      type: undefined,
      user: { id: 'u1', email: 'a@b.co', username: 'ivan', ip_address: '1.1.1.1' },
      request: { url: 'https://app.test/invite/tok?x=1', query_string: 'x=1', cookies: { a: 'b' } },
      exception: { values: [{ value: 'failed for a@b.co at https://app.test/x?token=1' }] },
    });
    expect(out.user).toEqual({ id: 'u1' });
    expect(out.request?.url).toBe('https://app.test/invite/[token]');
    expect(out.request?.query_string).toBeUndefined();
    expect(out.request?.cookies).toBeUndefined();
    expect(out.exception?.values?.[0]?.value).toBe('failed for [email] at https://app.test/x');
  });
  it('drops user entirely without an id', () => {
    expect(scrubEvent({ type: undefined, user: { email: 'a@b.co' } }).user).toBeUndefined();
  });
});

describe('parseTracesSampleRate', () => {
  it('defaults to 0 and clamps', () => {
    expect(parseTracesSampleRate(undefined)).toBe(0);
    expect(parseTracesSampleRate('abc')).toBe(0);
    expect(parseTracesSampleRate('0.1')).toBe(0.1);
    expect(parseTracesSampleRate('5')).toBe(1);
  });
});

describe('initMonitoring', () => {
  afterEach(() => vi.restoreAllMocks());

  it('does nothing without a DSN', async () => {
    expect(await initMonitoring({})).toBe(false);
    expect(isMonitoringActive()).toBe(false);
  });
  it('warns and skips for a non-EU DSN', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    expect(await initMonitoring({ VITE_SENTRY_DSN: 'https://k@o1.ingest.us.sentry.io/1' })).toBe(
      false,
    );
    expect(warn).toHaveBeenCalledOnce();
    expect(isMonitoringActive()).toBe(false);
  });
});

describe('scrubEvent (nested data)', () => {
  it('scrubs breadcrumbs, extra, contexts, tags and transaction', () => {
    const out = scrubEvent({
      type: undefined,
      transaction: '/invite/tok123?x=1',
      breadcrumbs: [
        { category: 'console', message: 'drop me' },
        { category: 'ui', message: 'mail a@b.co' },
      ],
      extra: { note: 'call +359 88 123 4567', nested: { url: 'https://app.test/x?t=1' } },
      contexts: { app: { who: 'a@b.co' } },
      tags: { page: 'ivan@example.bg' },
    });
    expect(out.transaction).toBe('/invite/[token]');
    expect(out.breadcrumbs).toEqual([{ category: 'ui', message: 'mail [email]' }]);
    expect(out.extra).toEqual({
      note: 'call [phone]',
      nested: { url: 'https://app.test/x' },
    });
    expect(out.contexts).toEqual({ app: { who: '[email]' } });
    expect(out.tags).toEqual({ page: '[email]' });
  });
});
