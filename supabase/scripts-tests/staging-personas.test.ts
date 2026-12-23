import { readFileSync, rmSync, statSync } from 'node:fs';
import path from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import { fixture, leaked, OTHER_REF, REF, script, type Fixture, type Main } from './staging-fakes';

const personas = await script<{
  main: Main;
  personaId: (key: string) => string;
  personaKeys: () => string[];
}>('staging-personas.mjs');
const keys = personas.personaKeys();

const made: Fixture[] = [];
afterEach(() => {
  for (const f of made.splice(0)) rmSync(f.root, { recursive: true, force: true });
});
function setup(...args: Parameters<typeof fixture>) {
  const f = fixture(...args);
  made.push(f);
  return f;
}

function fakeAdmin() {
  const passwords = new Map<string, string>();
  const events: string[] = [];
  return {
    passwords,
    events,
    deps: {
      sql: (text: string) => {
        events.push(text.startsWith('update auth.users') ? 'repair' : text);
        return Promise.resolve();
      },
      admin: {
        getUser: (id: string) =>
          Promise.resolve({ status: 200, user: { email: `${id}@example.org` } }),
        setPassword: (id: string, password: string) => {
          events.push('set');
          passwords.set(id, password);
          return Promise.resolve({ status: 200 });
        },
      },
    },
  };
}

const run = (f: Fixture, admin: ReturnType<typeof fakeAdmin>, argv: string[] = []) =>
  personas.main(argv, { root: f.root, env: f.env, io: f.io, ...admin.deps });

const file = (f: Fixture) =>
  JSON.parse(readFileSync(path.join(f.root, '.env.staging-personas.local'), 'utf8')) as Record<
    string,
    { email: string; password: string }
  >;

describe('staging-personas', () => {
  it('uses the id the seeds give a persona', () => {
    // md5('dm:u-member')::uuid
    expect(personas.personaId('u-member')).toMatch(
      /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/,
    );
  });

  it('gives every persona a random password, privately, after the token repair', async () => {
    const f = setup();
    const admin = fakeAdmin();
    await expect(run(f, admin)).resolves.toBe(0);
    expect(admin.events[0]).toBe('repair');
    expect(admin.passwords.size).toBe(keys.length);
    expect(new Set(admin.passwords.values()).size).toBe(keys.length);
    expect(Object.keys(file(f))).toEqual(keys);
    for (const name of ['.env.staging-personas.local', '.env.staging.local']) {
      expect(statSync(path.join(f.root, name)).mode & 0o777).toBe(0o600);
    }
    expect(readFileSync(path.join(f.root, '.env.staging.local'), 'utf8')).toContain(
      'PERSONA_PASSWORDS=',
    );
    expect(leaked(f.out.join('\n'), [...admin.passwords.values()])).toEqual([]);
  });

  it('keeps the passwords at the next run and replaces them with --rotate', async () => {
    const f = setup();
    const first = fakeAdmin();
    await run(f, first);
    const second = fakeAdmin();
    await run(f, second);
    expect(second.passwords).toEqual(first.passwords);
    const third = fakeAdmin();
    await run(f, third, ['--rotate']);
    expect([...third.passwords.values()].filter((p) => [...first.passwords.values()].includes(p))) //
      .toEqual([]);
  });

  it('in a workflow a missing password fails before anything changes', async () => {
    const f = setup();
    f.env.CI = 'true';
    const admin = fakeAdmin();
    await expect(run(f, admin)).rejects.toThrow('PERSONA_PASSWORDS');
    expect(admin.events).toEqual([]);
  });

  it('refuses a project that is not the configured staging project', async () => {
    const admin = fakeAdmin();
    await expect(run(setup({}, { link: OTHER_REF }), admin)).rejects.toThrow('link');
    await expect(run(setup({ PRODUCTION_PROJECT_REF: REF }), admin)).rejects.toThrow('production');
    expect(admin.events).toEqual([]);
  });
});
