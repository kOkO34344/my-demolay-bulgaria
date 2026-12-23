/// <reference types="node" />
import { afterEach, describe, expect, it, vi } from 'vitest';

import { codesFor, nextSmsPhone, type SinkMessage } from './sink';

vi.mock('./env', () => ({
  repoRoot: `${process.cwd()}/../..`,
  stackEnv: () => ({ SUPABASE_URL: 'http://stack.test', SUPABASE_ANON_KEY: 'anon' }),
}));

const message = (id: number, text: string): SinkMessage => ({
  id,
  createdAt: '2026-01-01T00:00:00Z',
  channel: 'email',
  to: 'a@example.org',
  subject: null,
  text,
});

const answering = (...pages: SinkMessage[][]) => {
  const fetch = vi.fn<typeof globalThis.fetch>();
  for (const items of pages) fetch.mockResolvedValueOnce(Response.json({ items }));
  vi.stubGlobal('fetch', fetch);
  return fetch;
};

afterEach(() => vi.unstubAllGlobals());

describe('codesFor', () => {
  it('takes the newest code and skips invitation links', async () => {
    const fetch = answering([
      message(3, 'Open http://app.test/invite/ab123456cd'),
      message(2, 'Your code is 654321.'),
      message(1, 'Your code is 111111.'),
    ]);
    await expect(codesFor('a@example.org')).resolves.toBe('654321');
    expect((fetch.mock.calls[0]?.[0] as URL).href).toContain('to=a%40example.org');
  });

  it('waits for a message newer than `after`', async () => {
    const old = message(1, '111111');
    answering([old], [message(2, '222222'), old]);
    await expect(codesFor('a@example.org', { after: 1 })).resolves.toBe('222222');
  });
});

describe('nextSmsPhone', () => {
  it('gives new numbers outside the test-code pool', () => {
    const [first, second] = [nextSmsPhone(), nextSmsPhone()];
    expect(first).toMatch(/^\+3590003\d{5}$/);
    expect(second).not.toBe(first);
  });
});
