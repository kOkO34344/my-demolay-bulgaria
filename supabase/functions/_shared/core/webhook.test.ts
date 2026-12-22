import { createHmac } from 'node:crypto';
import { readFileSync } from 'node:fs';
import path from 'node:path';

import { describe, expect, it } from 'vitest';

import { verifyWebhook } from './webhook.ts';

const key = Buffer.from('a-fake-hook-secret-of-32-bytes!!');
const secret = `v1,whsec_${key.toString('base64')}`;
const at = new Date('2026-01-01T00:00:00Z');
const seconds = String(at.getTime() / 1000);
const body = '{"user":{}}';

const sign = (b: string, ts: string, k = key) =>
  `v1,${createHmac('sha256', k).update(`msg_1.${ts}.${b}`).digest('base64')}`;

function verify(change: Record<string, string | null> = {}, input = {}) {
  const headers = new Headers({
    'webhook-id': 'msg_1',
    'webhook-timestamp': seconds,
    'webhook-signature': sign(body, seconds),
  });
  for (const [name, value] of Object.entries(change)) {
    if (value === null) headers.delete(name);
    else headers.set(name, value);
  }
  return verifyWebhook({ secret, headers, body, now: () => at, ...input });
}

describe('verifyWebhook', () => {
  it('accepts a correct signature, also among several', async () => {
    expect(await verify()).toEqual({ ok: true, id: 'msg_1' });
    const many = `v2,abc ${sign(body, seconds, Buffer.from('old'))} ${sign(body, seconds)}`;
    expect((await verify({ 'webhook-signature': many })).ok).toBe(true);
    expect((await verify({}, { secret: key.toString('base64') })).ok).toBe(true);
  });

  it.each([
    ['a changed body', {}, { body: `${body} ` }, 'bad_signature'],
    ['a wrong secret', {}, { secret: 'v1,whsec_b3RoZXI=' }, 'bad_signature'],
    ['an unreadable secret', {}, { secret: 'v1,whsec_%%%' }, 'bad_secret'],
    ['a junk signature', { 'webhook-signature': 'v1,%%%' }, {}, 'bad_signature'],
    ['a missing id', { 'webhook-id': null }, {}, 'missing_header'],
    ['a missing timestamp', { 'webhook-timestamp': null }, {}, 'missing_header'],
    ['a missing signature', { 'webhook-signature': null }, {}, 'missing_header'],
    ['a junk timestamp', { 'webhook-timestamp': 'yesterday' }, {}, 'stale'],
  ])('refuses %s', async (_, headers, input, reason) => {
    expect(await verify(headers, input)).toEqual({ ok: false, reason });
  });

  it('allows five minutes either way', async () => {
    const shifted = (s: number) => ({ now: () => new Date(at.getTime() + s * 1000) });
    for (const ok of [-300, 300]) expect((await verify({}, shifted(ok))).ok).toBe(true);
    for (const stale of [-301, 301]) {
      expect(await verify({}, shifted(stale))).toEqual({ ok: false, reason: 'stale' });
    }
  });

  it('compares signatures in constant time', () => {
    const source = readFileSync(path.join(import.meta.dirname, 'webhook.ts'), 'utf8');
    expect(source).toContain('constantTimeEqual(given, expected)');
    expect(source).not.toMatch(/(given|expected)\s*(===|==|!==)/);
  });
});
