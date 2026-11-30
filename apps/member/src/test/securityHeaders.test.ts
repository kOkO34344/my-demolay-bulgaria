import { describe, expect, it } from 'vitest';
import html from '../../index.html?raw';
import vercelRaw from '../../vercel.json?raw';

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
});
