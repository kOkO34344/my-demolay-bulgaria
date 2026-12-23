import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

import { REAL_CHAPTERS, parseChaptersFile } from './chapters.ts';
import {
  BootstrapAbort,
  maskEmail,
  projectRef,
  readServiceEnv,
  type BootstrapClient,
} from './client.ts';
import { main, run, type RunDeps } from './index.ts';

const REPO = path.resolve(import.meta.dirname, '../..');
const EXAMPLE = path.join(import.meta.dirname, 'chapters.example.json');
const EMAIL = 'first.admin@example.org';
const KEY = 'fictional-service-role-key-0000';
const ENV = { SUPABASE_URL: 'https://fictionalref.supabase.co', SUPABASE_SERVICE_ROLE_KEY: KEY };
const USER_ID = '00000000-0000-4000-8000-0000000000a1';

const tmp = () => mkdtempSync(path.join(os.tmpdir(), 'production-bootstrap-test-'));

interface Call {
  fn: string;
  args: Record<string, unknown>;
}

/** An in-memory stand-in for the service client. */
function fakeClient(over: { users?: Record<string, string>; rpc?: BootstrapClient['rpc'] } = {}) {
  const users = new Map(Object.entries(over.users ?? {}));
  const calls: Call[] = [];
  const created: string[] = [];
  const slugs = new Set<string>();
  const client: BootstrapClient = {
    findUserByEmail: (email) => Promise.resolve(users.get(email.toLowerCase()) ?? null),
    createUser: (email) => {
      created.push(email);
      users.set(email.toLowerCase(), USER_ID);
      return Promise.resolve(USER_ID);
    },
    rpc:
      over.rpc ??
      ((fn, args) => {
        calls.push({ fn, args });
        if (fn === 'service_chapter_create') {
          const slug = (args.p_input as { slug: string }).slug;
          const created = !slugs.has(slug);
          slugs.add(slug);
          return Promise.resolve({ chapterId: `chapter-${slug}`, created, mapped: created });
        }
        return Promise.resolve({ userId: args.p_user_id, role: 'sysadmin' });
      }),
  };
  return { client, calls, created };
}

function deps(over: Partial<RunDeps> = {}): RunDeps & { lines: string[] } {
  const lines: string[] = [];
  return { log: (l) => lines.push(l), env: {}, repoRoot: REPO, ...over, lines };
}

const ADMIN = ['admin', '--email', EMAIL, '--first-name', 'First', '--last-name', 'Admin'];

describe('helpers', () => {
  it('masks an email and reads the project reference', () => {
    expect(maskEmail('jane.doe@example.org')).toBe('j***@e***.org');
    expect(maskEmail('nonsense')).toBe('***');
    expect(projectRef('https://abcdef.supabase.co')).toBe('abcdef');
    expect(projectRef('not a url')).toBe('');
  });

  it('names the missing environment variables and no value', () => {
    expect(() => readServiceEnv({ SUPABASE_URL: 'https://x.supabase.co' })).toThrow(BootstrapAbort);
    try {
      readServiceEnv({});
    } catch (error) {
      expect((error as BootstrapAbort).details).toEqual([
        'SUPABASE_URL',
        'SUPABASE_SERVICE_ROLE_KEY',
      ]);
    }
  });
});

describe('admin', () => {
  it('is a dry run by default and contacts nothing', async () => {
    const d = deps();
    const { client, calls } = fakeClient();
    const result = await run(ADMIN, { ...d, client });
    expect(result.exitCode).toBe(0);
    expect(calls).toEqual([]);
    expect(d.lines.join('\n')).toContain('Dry run');
  });

  it('never logs the full email or the key', async () => {
    const d = deps({ env: ENV });
    const { client } = fakeClient({ users: { [EMAIL]: USER_ID } });
    await run([...ADMIN, '--apply', '--confirm-project', 'fictionalref'], { ...d, client });
    const output = d.lines.join('\n');
    expect(output).not.toContain(EMAIL);
    expect(output).not.toContain(KEY);
    expect(output).toContain(maskEmail(EMAIL));
  });

  it('rejects missing arguments and a bad email', async () => {
    await expect(run(['admin', '--email', EMAIL], deps())).rejects.toMatchObject({
      details: ['--first-name', '--last-name'],
    });
    await expect(
      run(['admin', '--email', 'nope', '--first-name', 'A', '--last-name', 'B'], deps()),
    ).rejects.toThrow('not an email address');
    await expect(run(['frobnicate'], deps())).rejects.toThrow('admin or chapters');
  });

  it('needs the confirmation and the environment to apply', async () => {
    await expect(run([...ADMIN, '--apply'], deps({ env: ENV }))).rejects.toMatchObject({
      details: ['--confirm-project'],
    });
    await expect(
      run([...ADMIN, '--apply', '--confirm-project', 'fictionalref'], deps()),
    ).rejects.toMatchObject({ details: ['SUPABASE_URL', 'SUPABASE_SERVICE_ROLE_KEY'] });
  });

  it('refuses a project reference that does not match the URL, before any call', async () => {
    const { client, calls, created } = fakeClient();
    await expect(
      run([...ADMIN, '--apply', '--confirm-project', 'otherref', '--create-user'], {
        ...deps({ env: ENV }),
        client,
      }),
    ).rejects.toThrow('does not match');
    expect(calls).toEqual([]);
    expect(created).toEqual([]);
  });

  it('bootstraps an existing account without creating one', async () => {
    const { client, calls, created } = fakeClient({ users: { [EMAIL]: USER_ID } });
    const result = await run([...ADMIN, '--apply', '--confirm-project', 'fictionalref'], {
      ...deps({ env: ENV }),
      client,
    });
    expect(result.userId).toBe(USER_ID);
    expect(created).toEqual([]);
    expect(calls).toHaveLength(1);
    expect(calls[0]?.fn).toBe('service_bootstrap_first_admin');
    expect(calls[0]?.args).toMatchObject({
      p_user_id: USER_ID,
      p_first_name: 'First',
      p_last_name: 'Admin',
    });
    expect(JSON.stringify(calls[0]?.args)).not.toMatch(/password|@/i);
  });

  it('stops when the account is missing, unless --create-user is given', async () => {
    const { client, calls, created } = fakeClient();
    await expect(
      run([...ADMIN, '--apply', '--confirm-project', 'fictionalref'], {
        ...deps({ env: ENV }),
        client,
      }),
    ).rejects.toThrow('No account matches');
    expect(calls).toEqual([]);
    expect(created).toEqual([]);
  });

  it('creates the account without a password with --create-user', async () => {
    const d = deps({ env: ENV });
    const { client, calls, created } = fakeClient();
    const result = await run(
      [...ADMIN, '--apply', '--confirm-project', 'fictionalref', '--create-user'],
      { ...d, client },
    );
    expect(created).toEqual([EMAIL]);
    expect(result.userId).toBe(USER_ID);
    expect(calls.map((c) => c.fn)).toEqual(['service_bootstrap_first_admin']);
    expect(d.lines.join('\n')).toContain('Forgot password');
  });

  it('reports PT409 as an existing administrator and logs no email', async () => {
    const { client } = fakeClient({
      users: { [EMAIL]: USER_ID },
      rpc: () => Promise.reject(new BootstrapAbort('The database refused', ['PT409'], 'PT409')),
    });
    const failure = await run([...ADMIN, '--apply', '--confirm-project', 'fictionalref'], {
      ...deps({ env: ENV }),
      client,
    }).catch((e: unknown) => e as BootstrapAbort);
    expect(failure).toBeInstanceOf(BootstrapAbort);
    expect((failure as BootstrapAbort).message).toContain('already exists');
    expect((failure as BootstrapAbort).message).not.toContain(EMAIL);
  });

  it('passes other database refusals on with their code only', async () => {
    const { client } = fakeClient({
      users: { [EMAIL]: USER_ID },
      rpc: () => Promise.reject(new BootstrapAbort('The database refused x', ['PT422'], 'PT422')),
    });
    await expect(
      run([...ADMIN, '--apply', '--confirm-project', 'fictionalref'], {
        ...deps({ env: ENV }),
        client,
      }),
    ).rejects.toMatchObject({ details: ['PT422'] });
  });

  it('main prints an abort without a stack and exits 1', async () => {
    const original = console.error;
    const seen: string[] = [];
    console.error = (...a: unknown[]) => void seen.push(a.join(' '));
    try {
      expect(await main(['admin'])).toBe(1);
    } finally {
      console.error = original;
    }
    expect(seen.join('\n')).toContain('Aborted: Arguments are missing');
  });
});

describe('chapters', () => {
  const ACTOR = 'actor@example.org';
  const privateFile = () => {
    const file = path.join(tmp(), 'chapters.json');
    writeFileSync(file, readFileSync(EXAMPLE, 'utf8'));
    return file;
  };

  it('the committed example has the five real slugs and codes and fictional content', () => {
    const entries = parseChaptersFile(readFileSync(EXAMPLE, 'utf8'));
    expect(entries.map((e) => [e.slug, e.code]).sort()).toEqual(
      Object.entries(REAL_CHAPTERS).sort(),
    );
    const text = readFileSync(EXAMPLE, 'utf8');
    expect(text).not.toMatch(/@/);
    expect(text).not.toMatch(/\+?\d{9,}/);
    expect(text).toMatch(/fictional/i);
  });

  it('shapes the input as create_chapter takes it', () => {
    const entry = parseChaptersFile(readFileSync(EXAMPLE, 'utf8'))[0];
    expect(entry?.input).toMatchObject({
      slug: 'sveta-sofia',
      status: 'active',
      name: { en: expect.any(String), bg: expect.any(String) },
      meeting: { schedule: { en: expect.any(String) }, venue: { bg: expect.any(String) } },
    });
  });

  it('a dry run reads the example inside the repository and contacts nothing', async () => {
    const d = deps();
    const { client, calls } = fakeClient();
    const result = await run(['chapters', '--file', EXAMPLE], { ...d, client });
    expect(result.exitCode).toBe(0);
    expect(calls).toEqual([]);
    expect(d.lines.join('\n')).toContain('5 of 5 chapters');
  });

  it('refuses a file inside the repository when applying', async () => {
    await expect(
      run(
        [
          'chapters',
          '--file',
          EXAMPLE,
          '--actor-email',
          ACTOR,
          '--apply',
          '--confirm-project',
          'fictionalref',
        ],
        { ...deps({ env: ENV }), client: fakeClient().client },
      ),
    ).rejects.toThrow('outside the repository');
  });

  it('applies five chapters as the actor and is idempotent', async () => {
    const file = privateFile();
    const { client, calls } = fakeClient({ users: { [ACTOR]: USER_ID } });
    const args = [
      'chapters',
      '--file',
      file,
      '--actor-email',
      ACTOR,
      '--apply',
      '--confirm-project',
      'fictionalref',
    ];
    const first = await run(args, { ...deps({ env: ENV }), client });
    expect(first.chapters).toEqual({ created: 5, mapped: 0, unchanged: 0 });
    expect(
      calls.every((c) => c.fn === 'service_chapter_create' && c.args.p_actor === USER_ID),
    ).toBe(true);
    expect(calls.map((c) => c.args.p_code).sort()).toEqual(Object.values(REAL_CHAPTERS).sort());
    const second = await run(args, { ...deps({ env: ENV }), client });
    expect(second.chapters).toEqual({ created: 0, mapped: 0, unchanged: 5 });
  });

  it('needs the actor email and a known actor to apply', async () => {
    const file = privateFile();
    await expect(
      run(
        ['chapters', '--file', file, '--apply', '--confirm-project', 'fictionalref'],
        deps({ env: ENV }),
      ),
    ).rejects.toMatchObject({ details: ['--actor-email'] });
    await expect(
      run(
        [
          'chapters',
          '--file',
          file,
          '--actor-email',
          ACTOR,
          '--apply',
          '--confirm-project',
          'fictionalref',
        ],
        {
          ...deps({ env: ENV }),
          client: fakeClient().client,
        },
      ),
    ).rejects.toThrow('matches no account');
  });

  it('refuses a mismatched project reference before any call', async () => {
    const { client, calls } = fakeClient({ users: { [ACTOR]: USER_ID } });
    await expect(
      run(
        [
          'chapters',
          '--file',
          privateFile(),
          '--actor-email',
          ACTOR,
          '--apply',
          '--confirm-project',
          'x',
        ],
        {
          ...deps({ env: ENV }),
          client,
        },
      ),
    ).rejects.toThrow('does not match');
    expect(calls).toEqual([]);
  });
});

describe('the chapters file', () => {
  const base = () =>
    JSON.parse(readFileSync(EXAMPLE, 'utf8')) as { chapters: Record<string, unknown>[] };
  const problems = (data: unknown): string[] => {
    try {
      parseChaptersFile(JSON.stringify(data));
    } catch (error) {
      return (error as BootstrapAbort).details;
    }
    return [];
  };

  it('refuses text that is not JSON and an empty list', () => {
    expect(() => parseChaptersFile('{')).toThrow('not valid JSON');
    expect(() => parseChaptersFile('{"chapters": []}')).toThrow('non-empty');
  });

  it('refuses an unknown slug, a wrong code and a duplicate, naming positions only', () => {
    const data = base();
    data.chapters[0] = { ...data.chapters[0], slug: 'not-real' };
    data.chapters[1] = { ...data.chapters[1], code: '066999' };
    data.chapters[2] = { ...data.chapters[3] };
    const found = problems(data);
    expect(found).toContain('chapters[0].slug: not one of the five real chapters');
    expect(found).toContain('chapters[1].code: does not match the registry code of its slug');
    expect(found).toContain('chapters[3].slug: listed twice');
  });

  it('refuses missing names, a missing meeting and a bad date', () => {
    const data = base();
    data.chapters[0] = {
      ...data.chapters[0],
      name: { en: 'Only English' },
      foundedAt: '1 May',
      meeting: null,
    };
    const found = problems(data);
    expect(found).toContain('chapters[0].name.bg: required');
    expect(found).toContain('chapters[0].foundedAt: a date as YYYY-MM-DD');
    expect(found).toContain('chapters[0].meeting: required');
    expect(found.join(' ')).not.toContain('Only English');
  });
});
