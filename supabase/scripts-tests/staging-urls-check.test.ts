import { readFileSync } from 'node:fs';
import path from 'node:path';

import { describe, expect, it } from 'vitest';

import { fakeFetch, repo, script, type Request } from './staging-fakes';

const urls = await script<{
  check: (base: string, deps: Record<string, unknown>) => Promise<string[]>;
  expectedCsp: () => string;
}>('staging-urls-check.mjs');

const jwt = (role: string) =>
  [{ alg: 'HS256' }, { role }]
    .map((part) => Buffer.from(JSON.stringify(part)).toString('base64url'))
    .join('.') + '.c2ln';

const HEADERS = {
  'x-robots-tag': 'noindex, nofollow',
  'content-security-policy': urls.expectedCsp(),
  'strict-transport-security': 'max-age=63072000',
};

function site(
  overrides: {
    headers?: Record<string, string>;
    robots?: string;
    key?: string;
    status?: number;
  } = {},
) {
  const files: Record<string, string> = {
    '/assets/index-a.js': 'const x = () => import("./chunk-b.js")',
    '/assets/chunk-b.js': `const key="${overrides.key ?? jwt('anon')}"`,
    '/robots.txt':
      overrides.robots ?? readFileSync(path.join(repo, 'apps/member/public/robots.txt'), 'utf8'),
  };
  const html = '<script type="module" src="/assets/index-a.js"></script>';
  return fakeFetch((r: Request) => {
    const file = files[r.url.pathname];
    if (file !== undefined) return new Response(file);
    return new Response(html, {
      status: overrides.status ?? 200,
      headers: overrides.headers ?? HEADERS,
    });
  }).fetch;
}

const check = (overrides?: Parameters<typeof site>[0]) =>
  urls.check('https://app.example.org', { fetch: site(overrides) });

describe('staging-urls-check', () => {
  it('passes a deployment with the headers, robots.txt and the publishable key', async () => {
    await expect(check()).resolves.toEqual([]);
    const publishable = ['sb', 'publishable', 'abcdefgh1234'].join('_');
    await expect(check({ key: publishable })).resolves.toEqual([]);
  });

  it('finds missing headers, an open robots.txt and a login wall', async () => {
    const problems = await check({ headers: {}, robots: 'User-agent: *\nAllow: /\n' });
    for (const text of ['X-Robots-Tag', 'Content-Security-Policy', 'Strict-Transport', 'robots']) {
      expect(problems.join('\n')).toContain(text);
    }
    expect((await check({ status: 401 })).join('\n')).toContain('Vercel Authentication');
  });

  it('refuses a service key in a lazy chunk and a build without a key', async () => {
    expect((await check({ key: jwt('service_role') })).join('\n')).toContain('service_role');
    expect((await check({ key: ['sb', 'secret', 'abcdefgh1234'].join('_') })).join('\n')).toContain(
      'a secret key',
    );
    expect((await check({ key: 'nothing' })).join('\n')).toContain('no publishable key');
  });
});
