import { describe, expect, it } from 'vitest';
import html from '../../index.html?raw';
import vercelRaw from '../../vercel.json?raw';

import { addOriginToCsp, loopbackOrigin, withPreviewOrigin } from '@/lib/previewHeaders';

const vercel = JSON.parse(vercelRaw) as {
  headers: { source: string; headers: { key: string; value: string }[] }[];
};

const globalHeaders = Object.fromEntries(
  (vercel.headers.find((block) => block.source === '/(.*)')?.headers ?? []).map((h) => [
    h.key,
    h.value,
  ]),
);

/** Bodies of every inline (src-less) <script> in index.html. */
function inlineScripts(): string[] {
  return [...html.matchAll(/<script(?<attrs>[^>]*)>(?<body>[\s\S]*?)<\/script>/g)]
    .filter((m) => !/\ssrc\s*=/.test(m.groups?.attrs ?? ''))
    .map((m) => m.groups?.body ?? '');
}

async function sha256Base64(text: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return btoa(String.fromCharCode(...new Uint8Array(digest)));
}

function directive(csp: string, name: string): string[] {
  const found = csp.split(';').map((d) => d.trim().split(/\s+/));
  return found.find(([n]) => n === name)?.slice(1) ?? [];
}

describe('security headers (vercel.json)', () => {
  const csp = globalHeaders['Content-Security-Policy'] ?? '';

  it('has a CSP', () => {
    expect(csp).not.toBe('');
  });

  it('lists the sha256 of every inline script in index.html', async () => {
    const scripts = inlineScripts();
    expect(scripts.length).toBeGreaterThan(0);
    const scriptSrc = directive(csp, 'script-src');
    for (const body of scripts) {
      const hash = await sha256Base64(body);
      expect(scriptSrc).toContain(`'sha256-${hash}'`);
    }
  });

  it('does not allow unsafe script sources', () => {
    const scriptSrc = directive(csp, 'script-src');
    expect(scriptSrc).toContain("'self'");
    expect(scriptSrc).not.toContain("'unsafe-inline'");
    expect(scriptSrc).not.toContain("'unsafe-eval'");
  });

  it('runs the PDF reader worker from our own origin: no blob worker, frame or object', () => {
    // pdf.js loads its worker from a hashed same-origin asset (/assets/pdf.worker.min-*.mjs), so
    // 'self' is all the reader needs. Rendering is on canvas: no iframe, embed or object.
    expect(directive(csp, 'worker-src')).toEqual(["'self'"]);
    for (const name of ['script-src', 'worker-src', 'frame-src', 'object-src', 'child-src']) {
      expect(directive(csp, name)).not.toContain('blob:');
    }
    expect(directive(csp, 'frame-src')).toEqual(['https://challenges.cloudflare.com']);
    expect(directive(csp, 'object-src')).toEqual(["'none'"]);
    expect(directive(csp, 'connect-src')).not.toContain('blob:');
  });

  it('locks down framing, base, forms and plugins', () => {
    expect(directive(csp, 'default-src')).toEqual(["'self'"]);
    expect(directive(csp, 'frame-ancestors')).toEqual(["'none'"]);
    expect(directive(csp, 'base-uri')).toEqual(["'self'"]);
    expect(directive(csp, 'form-action')).toEqual(["'self'"]);
    expect(directive(csp, 'object-src')).toEqual(["'none'"]);
    expect(csp).toContain('upgrade-insecure-requests');
  });

  it('sets the transport and isolation headers and keeps the member area unindexed', () => {
    expect(globalHeaders['Strict-Transport-Security']).toBe('max-age=63072000; includeSubDomains');
    expect(globalHeaders['Cross-Origin-Opener-Policy']).toBe('same-origin');
    expect(globalHeaders['Cross-Origin-Resource-Policy']).toBe('same-origin');
    expect(globalHeaders['X-Robots-Tag']).toBe('noindex, nofollow');
    expect(globalHeaders['X-Content-Type-Options']).toBe('nosniff');
  });

  it('has no header block for the unused registerSW.js', () => {
    expect(vercel.headers.some((block) => block.source === '/registerSW.js')).toBe(false);
  });

  it('loads signed images from Supabase and connects to it, and nothing else remote', () => {
    // One project host (production on main; the staging branch carries its own, docs/STAGING.md).
    const host = /^https:\/\/([a-z0-9]{20})\.supabase\.co$/.exec(
      directive(csp, 'img-src')[3] ?? '',
    )?.[1];
    expect(host).toBeDefined();
    expect(directive(csp, 'img-src')).toEqual([
      "'self'",
      'data:',
      'blob:',
      `https://${host}.supabase.co`,
    ]);
    expect(directive(csp, 'connect-src')).toEqual([
      "'self'",
      `https://${host}.supabase.co`,
      `wss://${host}.supabase.co`,
      'https://*.ingest.de.sentry.io',
    ]);
  });

  it('names the project host, never a wildcard of all Supabase projects', () => {
    expect(csp).not.toContain('*.supabase.co');
  });

  it('lets only Cloudflare Turnstile load its script and frame, for the sign-up human check', () => {
    expect(directive(csp, 'script-src')).toContain('https://challenges.cloudflare.com');
    expect(directive(csp, 'frame-src')).toEqual(['https://challenges.cloudflare.com']);
  });

  it('sends no referrer from invitation links, after the catch-all block', () => {
    const sources = vercel.headers.map((block) => block.source);
    const invite = vercel.headers.find((block) => block.source === '/invite/(.*)');
    expect(invite?.headers).toEqual([{ key: 'Referrer-Policy', value: 'no-referrer' }]);
    expect(sources.indexOf('/invite/(.*)')).toBeGreaterThan(sources.indexOf('/(.*)'));
  });
});

describe('preview headers for the stack e2e suite (M4a decision 14)', () => {
  const headers = {
    'Content-Security-Policy': globalHeaders['Content-Security-Policy'] ?? '',
    X: 'y',
  };
  const origin = 'http://127.0.0.1:63321';

  it('adds the local origin to connect-src and img-src only, and keeps the rest', () => {
    const csp = withPreviewOrigin(headers, origin)['Content-Security-Policy'] ?? '';
    expect(directive(csp, 'connect-src')).toContain(origin);
    expect(directive(csp, 'img-src')).toContain(origin);
    expect(directive(csp, 'script-src')).not.toContain(origin);
    expect(directive(csp, 'default-src')).toEqual(["'self'"]);
    expect(csp).toContain('upgrade-insecure-requests');
    expect(withPreviewOrigin(headers, origin).X).toBe('y');
  });

  it('leaves the headers alone without an origin', () => {
    expect(withPreviewOrigin(headers, undefined)).toBe(headers);
    expect(withPreviewOrigin(headers, '  ')).toBe(headers);
  });

  it('accepts loopback origins only', () => {
    expect(loopbackOrigin('http://localhost:54321')).toBe('http://localhost:54321');
    expect(loopbackOrigin('http://127.0.0.1:63321/')).toBe('http://127.0.0.1:63321');
    expect(() => loopbackOrigin('https://abc.supabase.co')).toThrow(/local stack/);
    expect(() => loopbackOrigin('http://127.0.0.1:63321/rest/v1')).toThrow(/without a path/);
    expect(() => loopbackOrigin('ftp://127.0.0.1')).toThrow(/local stack/);
    expect(() => loopbackOrigin('nope')).toThrow(/not a URL/);
  });

  it('does not add an origin twice', () => {
    const once = addOriginToCsp("img-src 'self'; connect-src 'self'", origin);
    expect(addOriginToCsp(once, origin)).toBe(once);
  });
});
