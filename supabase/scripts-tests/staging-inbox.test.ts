import { rmSync } from 'node:fs';

import { afterEach, describe, expect, it } from 'vitest';

import { fakeFetch, fixture, leaked, REF, script, SECRETS, type Fixture } from './staging-fakes';

const inbox = await script('staging-inbox.mjs');

let f: Fixture;
afterEach(() => rmSync(f.root, { recursive: true, force: true }));

const run = (argv: string[], fetch: unknown) =>
  inbox.main(argv, { root: f.root, env: f.env, io: f.io, fetch });

describe('staging-inbox', () => {
  it('asks dev-sink with the token and prints the messages, never the token', async () => {
    f = fixture();
    const api = fakeFetch(() => ({
      items: [
        {
          id: 1,
          createdAt: '2026-12-22T10:00:00Z',
          channel: 'sms',
          to: '359000000900',
          subject: null,
          text: 'code 123456',
          meta: {},
        },
      ],
    }));
    await expect(run(['+359000000900'], api.fetch)).resolves.toBe(0);
    const [request] = api.requests;
    expect(request?.url.origin).toBe(`https://${REF}.supabase.co`);
    expect(request?.url.pathname).toBe('/functions/v1/dev-sink');
    expect(request?.url.searchParams.get('to')).toBe('+359000000900');
    expect(request?.headers['x-dm-sink-token']).toBe(SECRETS.SINK_VIEW_TOKEN);
    expect(f.out.join('\n')).toContain('code 123456');
    expect(leaked(f.out.join('\n'))).toEqual([]);
  });

  it('says when there is nothing, and fails on a refusal or a wrong call', async () => {
    f = fixture();
    await run(['a@example.org'], fakeFetch(() => ({ items: [] })).fetch);
    expect(f.out.join('\n')).toContain('No messages');
    const refused = fakeFetch(() => new Response('', { status: 401 }));
    await expect(run(['a@example.org'], refused.fetch)).rejects.toThrow('401');
    await expect(run([], refused.fetch)).rejects.toThrow('usage');
  });

  it('never asks the production project', async () => {
    f = fixture({ PRODUCTION_PROJECT_REF: REF });
    const api = fakeFetch(() => ({ items: [] }));
    await expect(run(['a@example.org'], api.fetch)).rejects.toThrow('production');
    expect(api.requests).toEqual([]);
  });
});
