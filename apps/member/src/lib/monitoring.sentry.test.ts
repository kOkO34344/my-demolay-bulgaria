import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { BrowserOptions } from '@sentry/react';

const init = vi.fn<(options: BrowserOptions) => void>();
const captureException = vi.fn();

vi.mock('@sentry/react', () => ({ init, captureException }));

const EU_DSN = 'https://k@o1.ingest.de.sentry.io/1';

describe('initMonitoring with an EU DSN', () => {
  beforeEach(() => {
    vi.resetModules();
    init.mockClear();
    captureException.mockClear();
  });
  afterEach(() => vi.restoreAllMocks());

  it('initialises Sentry with every privacy setting off and the scrubbers wired', async () => {
    const m = await import('./monitoring');
    expect(await m.initMonitoring({ VITE_SENTRY_DSN: EU_DSN, MODE: 'staging' })).toBe(true);
    expect(m.isMonitoringActive()).toBe(true);
    expect(init).toHaveBeenCalledOnce();
    const options = init.mock.calls[0]![0];
    const { beforeSend, beforeBreadcrumb } = options;
    expect(options).toMatchObject({
      dsn: EU_DSN,
      environment: 'staging',
      dataCollection: {
        userInfo: false,
        cookies: false,
        httpHeaders: false,
        httpBodies: [],
        urlQueryParams: false,
      },
      tracesSampleRate: 0,
    });
    const sent = (await beforeSend?.({ type: undefined, user: { email: 'a@b.co' } }, {})) ?? null;
    expect(sent?.user).toBeUndefined();
    expect(beforeBreadcrumb?.({ category: 'console' }, undefined)).toBeNull();
  });

  it('forwards errors with context once active', async () => {
    const m = await import('./monitoring');
    await m.initMonitoring({ VITE_SENTRY_DSN: EU_DSN });
    const err = new Error('boom');
    m.reportError(err, { where: 'route' });
    expect(captureException).toHaveBeenCalledWith(err, { extra: { where: 'route' } });
    m.reportError(err);
    expect(captureException).toHaveBeenLastCalledWith(err, undefined);
  });

  it('does not capture when inactive and logs only in DEV', async () => {
    const m = await import('./monitoring');
    const spy = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    m.reportError(new Error('x'));
    expect(captureException).not.toHaveBeenCalled();
    expect(spy).toHaveBeenCalledTimes(import.meta.env.DEV ? 1 : 0);
  });
});
