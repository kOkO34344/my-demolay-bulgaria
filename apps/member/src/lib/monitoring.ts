/**
 * Error reporting (Sentry, EU region, no personal data).
 *
 * `@sentry/react` is loaded through a dynamic import only when VITE_SENTRY_DSN is set, so the default
 * build pays nothing. The scrubbing functions are pure and exported for tests.
 */
import type * as SentryReact from '@sentry/react';
import type { Breadcrumb, ErrorEvent } from '@sentry/react';

export interface MonitoringEnv {
  VITE_SENTRY_DSN?: string;
  VITE_SENTRY_ENVIRONMENT?: string;
  VITE_SENTRY_TRACES_SAMPLE_RATE?: string;
  MODE?: string;
}

const EU_HOST = /\.ingest\.de\.sentry\.io$/i;
const EMAIL = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g;
const PHONE = /(?<![\w.])\+?\d[\d\s().-]{7,}\d(?![\w])/g;
const INVITE_SEGMENT = /\/invite\/[^/?#\s]+/g;
const URL_IN_TEXT = /https?:\/\/[^\s"'<>]+/g;

/** True for a DSN whose ingest host is in the EU region (*.ingest.de.sentry.io). */
export function isEuDsn(dsn: string): boolean {
  try {
    const url = new URL(dsn);
    return url.protocol === 'https:' && EU_HOST.test(url.hostname);
  } catch {
    return false;
  }
}

export function redactText(text: string): string {
  return text.replace(EMAIL, '[email]').replace(PHONE, '[phone]');
}

/** Removes the query string, the fragment and the invite token from a URL or path. */
export function scrubUrl(url: string): string {
  const cut = url.split(/[?#]/, 1)[0] ?? '';
  return cut.replace(INVITE_SEGMENT, '/invite/[token]');
}

/** Scrubs every URL embedded in free text, then redacts emails and phone numbers. */
function scrubText(text: string): string {
  return redactText(
    text.replace(URL_IN_TEXT, (u) => scrubUrl(u)).replace(INVITE_SEGMENT, '/invite/[token]'),
  );
}

function scrubValue(value: unknown, depth = 0): unknown {
  if (typeof value === 'string') return scrubText(value);
  if (depth > 6 || value === null || typeof value !== 'object') return value;
  if (Array.isArray(value)) return value.map((v) => scrubValue(v, depth + 1));
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(value)) out[k] = scrubValue(v, depth + 1);
  return out;
}

export function scrubBreadcrumb(breadcrumb: Breadcrumb): Breadcrumb | null {
  if (breadcrumb.category === 'console') return null;
  const next: Breadcrumb = { ...breadcrumb };
  if (next.message) next.message = scrubText(next.message);
  if (next.data) {
    const data: Record<string, unknown> = {};
    for (const [key, value] of Object.entries(next.data)) {
      data[key] =
        typeof value === 'string' && /url|from|to/i.test(key)
          ? scrubText(scrubUrl(value))
          : scrubValue(value);
    }
    next.data = data;
  }
  return next;
}

export function scrubEvent<T extends ErrorEvent>(event: T): T {
  const next: T = { ...event };
  // Keep only an opaque id.
  if (next.user?.id !== undefined) next.user = { id: String(next.user.id) };
  else delete next.user;
  delete (next as { server_name?: string }).server_name;
  if (next.request) {
    const request = { ...next.request };
    if (request.url) request.url = scrubUrl(request.url);
    delete request.query_string;
    delete request.cookies;
    delete request.headers;
    delete request.data;
    next.request = request;
  }
  if (next.message) next.message = scrubText(next.message);
  if (next.exception?.values) {
    next.exception = {
      ...next.exception,
      values: next.exception.values.map((v) => (v.value ? { ...v, value: scrubText(v.value) } : v)),
    };
  }
  if (next.breadcrumbs) {
    next.breadcrumbs = next.breadcrumbs
      .map((b) => scrubBreadcrumb(b))
      .filter((b): b is Breadcrumb => b !== null);
  }
  if (next.transaction) next.transaction = scrubUrl(next.transaction);
  if (next.extra) next.extra = scrubValue(next.extra) as typeof next.extra;
  if (next.contexts) next.contexts = scrubValue(next.contexts) as typeof next.contexts;
  if (next.tags) next.tags = scrubValue(next.tags) as typeof next.tags;
  return next;
}

/** A streamed span as `beforeSendSpan` receives it (SDK v11 streams spans by default). */
export type SpanPayload = Parameters<NonNullable<SentryReact.BrowserOptions['beforeSendSpan']>>[0];

const PATH_QUERY = /(\/[^\s?#]*)[?#]\S*/g;

/**
 * Scrubs a performance span: its name (e.g. "GET /invite/<token>?x=1") and string attributes such
 * as `url.full`. Query-string attributes are dropped. Without this, enabling tracing would send
 * invite tokens and query strings that `beforeSend` never sees.
 */
export function scrubSpan(span: SpanPayload): SpanPayload {
  const clean = (text: string) => scrubText(text).replace(PATH_QUERY, '$1');
  const attributes: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(span.attributes ?? {})) {
    if (/query/i.test(key)) continue;
    attributes[key] = typeof value === 'string' ? clean(value) : scrubValue(value);
  }
  return { ...span, name: clean(span.name), attributes };
}

export function parseTracesSampleRate(raw: string | undefined): number {
  const n = Number(raw?.trim());
  return raw && Number.isFinite(n) ? Math.min(1, Math.max(0, n)) : 0;
}

type SentryModule = typeof SentryReact;
let sentry: SentryModule | null = null;

export function isMonitoringActive(): boolean {
  return sentry !== null;
}

/** Initialises Sentry when a valid EU DSN is configured. Resolves to whether it is active. */
export async function initMonitoring(raw: MonitoringEnv): Promise<boolean> {
  const dsn = raw.VITE_SENTRY_DSN?.trim();
  if (!dsn) return false;
  if (!isEuDsn(dsn)) {
    console.warn(
      'Monitoring disabled: VITE_SENTRY_DSN must be an EU ingest host (*.ingest.de.sentry.io).',
    );
    return false;
  }
  try {
    const mod = await import('@sentry/react');
    mod.init({
      dsn,
      environment: raw.VITE_SENTRY_ENVIRONMENT?.trim() || raw.MODE || 'production',
      // SDK v11 replaced `sendDefaultPii` with `dataCollection`; every category is switched off.
      dataCollection: {
        userInfo: false,
        cookies: false,
        httpHeaders: false,
        httpBodies: [],
        urlQueryParams: false,
      },
      tracesSampleRate: parseTracesSampleRate(raw.VITE_SENTRY_TRACES_SAMPLE_RATE),
      beforeSend: (event) => scrubEvent(event),
      beforeSendSpan: (span) => scrubSpan(span),
      beforeBreadcrumb: (breadcrumb) => scrubBreadcrumb(breadcrumb),
    });
    sentry = mod;
    return true;
  } catch {
    return false;
  }
}

/** Reports an error when monitoring is active; otherwise logs it in development only. */
export function reportError(error: unknown, context?: Record<string, unknown>): void {
  if (sentry) {
    sentry.captureException(error, context ? { extra: context } : undefined);
  } else if (import.meta.env.DEV) {
    console.error(error);
  }
}
