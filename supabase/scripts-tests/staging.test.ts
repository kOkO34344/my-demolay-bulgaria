import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import {
  apiKeys,
  fakeFetch,
  fixture,
  leaked,
  MIGRATIONS,
  OTHER_REF,
  PUBLISHABLE,
  REF,
  repo,
  script,
  SECRETS,
  SERVICE,
  type Fixture,
  type Main,
} from './staging-fakes';

interface Cli {
  main: Main;
  SUBCOMMANDS: string[];
  parseMigrationList: (text: string) => Array<{ local: string; remote: string }>;
}
const cli = await script<Cli>('staging-cli.mjs');
const lib = await script<{ FUNCTION_ENV: string[]; KNOWN_ENV: string[] }>('lib/staging.mjs');

const made: Fixture[] = [];
function setup(...args: Parameters<typeof fixture>) {
  const f = fixture(...args);
  made.push(f);
  return f;
}
afterEach(() => {
  for (const f of made.splice(0)) rmSync(f.root, { recursive: true, force: true });
});

function run(f: Fixture, argv: string[], deps: Record<string, unknown> = {}) {
  return cli.main(argv, { root: f.root, env: f.env, io: f.io, ...deps });
}

const read = (f: Fixture, file: string) => readFileSync(path.join(f.root, file), 'utf8');
const noPersonas = () => Promise.resolve(0);

const PROJECT_COMMANDS = [
  ['apply', '--confirm', REF],
  ['functions'],
  ['secrets'],
  ['secrets', '--generate'],
  ['auth-config'],
  ['schedules'],
  ['gate'],
  ['status'],
];

describe('staging.sh refusals', () => {
  it.each(PROJECT_COMMANDS)('%s refuses an empty project reference', async (...argv) => {
    const f = setup({ STAGING_PROJECT_REF: '' });
    const api = fakeFetch(() => ({}));
    await expect(run(f, argv, { fetch: api.fetch })).rejects.toThrow('STAGING_PROJECT_REF');
    expect(f.calls()).toEqual([]);
    expect(api.requests).toEqual([]);
  });

  it.each(PROJECT_COMMANDS)('%s refuses the production project', async (...argv) => {
    const f = setup({ PRODUCTION_PROJECT_REF: REF });
    await expect(run(f, argv)).rejects.toThrow('production project');
    expect(f.calls()).toEqual([]);
  });

  it.each(PROJECT_COMMANDS)('%s refuses another linked project', async (...argv) => {
    const f = setup({}, { link: OTHER_REF });
    await expect(run(f, argv)).rejects.toThrow('not STAGING_PROJECT_REF');
    expect(f.calls()).toEqual([]);
  });

  it('link and check refuse the production project too', async () => {
    const f = setup({ PRODUCTION_PROJECT_REF: REF }, { link: '' });
    await expect(run(f, ['link'])).rejects.toThrow('production project');
    await expect(run(f, ['check'])).rejects.toThrow('production project');
  });

  it('link links the configured project', async () => {
    const f = setup({}, { link: '' });
    await expect(run(f, ['link'])).resolves.toBe(0);
    expect(f.calls()).toContain(`supabase link --project-ref ${REF}`);
  });

  it('the shell script passes its arguments on and refuses without a reference', () => {
    const result = spawnSync('bash', [path.join(repo, 'scripts/staging.sh'), 'functions'], {
      encoding: 'utf8',
      // The variables win over a real .env.staging.local of this checkout, so it refuses either way.
      env: { PATH: process.env.PATH, PRODUCTION_PROJECT_REF: REF, STAGING_PROJECT_REF: REF },
    });
    expect(result.status).toBe(1);
    expect(result.stderr).toContain('production project');
  });
});

describe('apply', () => {
  const apply = (f: Fixture, argv: string[] = ['--confirm', REF], deps = {}) =>
    run(f, ['apply', ...argv], { personas: noPersonas, ...deps });

  it('rebuilds with db reset --linked after the checks, never db push', async () => {
    const f = setup();
    const seen: string[][] = [];
    await apply(f, ['--confirm', REF], {
      personas: (argv: string[]) => {
        seen.push(argv);
        return Promise.resolve(0);
      },
    });
    const calls = f.calls();
    const order = [
      'git status --porcelain',
      'check-migrations --lint',
      'npm run db:gen:check',
      'supabase db reset --linked --yes',
      'supabase migration list --linked',
    ].map((call) => calls.indexOf(call));
    expect(order.every((i) => i >= 0)).toBe(true);
    expect([...order].sort((a, b) => a - b)).toEqual(order);
    expect(calls.join('\n')).not.toContain('db push');
    expect(seen).toEqual([[]]);
    const text = f.out.join('\n');
    expect(text).toContain('Everything testers had entered is gone');
    expect(text).toContain('functions');
    expect(text).toContain('schedules');
    expect(leaked(text)).toEqual([]);
    expect(existsSync(path.join(f.root, 'supabase/.remote-applied'))).toBe(false);
  });

  it('asks for the reference and changes nothing on a wrong or missing one', async () => {
    const f = setup();
    await expect(apply(f, ['--confirm', OTHER_REF])).rejects.toThrow('does not match');
    await expect(apply(f, [], { prompt: () => Promise.resolve('yes') })).rejects.toThrow(
      'does not match',
    );
    expect(f.calls().join('\n')).not.toContain('db reset');
    await expect(apply(f, [], { prompt: () => Promise.resolve(`${REF}\n`) })).resolves.toBe(0);
  });

  it('refuses without a terminal and without --confirm', async () => {
    const f = setup();
    await expect(apply(f, [])).rejects.toThrow('--confirm');
    expect(f.calls().join('\n')).not.toContain('db reset');
  });

  it('refuses a dirty tree', async () => {
    const f = setup();
    f.env.FAKE_GIT_STATUS = ' M file';
    await expect(apply(f)).rejects.toThrow('clean tree');
    expect(f.calls().join('\n')).not.toContain('supabase');
  });

  it('fails when the remote migrations differ', async () => {
    const f = setup();
    writeFileSync(path.join(f.root, 'supabase/migrations/20260101920060_new.sql'), '-- x\n');
    await expect(apply(f)).rejects.toThrow('missing: 20260101920060');
  });

  it('fails when the passwords fail', async () => {
    const f = setup();
    await expect(apply(f, undefined, { personas: () => Promise.resolve(1) })).rejects.toThrow(
      'do not hand out',
    );
  });

  it('in a workflow, a missing persona password stops it before the reset', async () => {
    const f = setup();
    f.env.CI = 'true';
    await expect(apply(f)).rejects.toThrow('PERSONA_PASSWORDS');
    expect(f.calls().join('\n')).not.toContain('db reset');
  });

  it('reads the migration table', () => {
    const [a] = MIGRATIONS;
    expect(cli.parseMigrationList(`  Local | Remote\n ${a} |  | \n | ${a} | x`)).toEqual([
      { local: a, remote: '' },
      { local: '', remote: a },
    ]);
  });
});

describe('functions', () => {
  it('deploys every function, without the platform JWT check', async () => {
    const f = setup();
    await run(f, ['functions']);
    const call = f.calls().find((c) => c.startsWith('supabase functions deploy'));
    for (const name of readdirSync(path.join(repo, 'supabase/functions'))) {
      if (existsSync(path.join(repo, 'supabase/functions', name, 'index.ts'))) {
        expect(call).toContain(` ${name} `);
      }
    }
    expect(call).toContain('--no-verify-jwt');
    expect(call).toContain('--use-api');
    expect(call).toContain('--import-map supabase/functions/deno.json');
    expect(existsSync(path.join(repo, 'supabase/functions/deno.json'))).toBe(true);
  });

  it('leaves dev-sink out for production', async () => {
    const f = setup({ DM_ENV: 'production' });
    await run(f, ['functions']);
    const call = f.calls().find((c) => c.startsWith('supabase functions deploy'));
    expect(call).toContain('health');
    expect(call).not.toContain('dev-sink');
  });
});

describe('secrets', () => {
  const sent = (api: ReturnType<typeof fakeFetch>) =>
    Object.fromEntries(
      (api.requests[0]?.body as Array<{ name: string; value: string }>).map((s) => [
        s.name,
        s.value,
      ]),
    );

  it('sends the function settings only, and prints no value', async () => {
    const f = setup();
    const api = fakeFetch(() => ({}));
    await run(f, ['secrets'], { fetch: api.fetch });
    expect(api.requests[0]?.url.pathname).toBe(`/v1/projects/${REF}/secrets`);
    const body = sent(api);
    expect(body).toMatchObject({
      DM_ENV: 'staging',
      EMAIL_PROVIDER: 'sink',
      SMS_PROVIDER: 'sink',
      SCHEDULER_KEY: SECRETS.SCHEDULER_KEY,
    });
    for (const name of Object.keys(body)) expect(lib.FUNCTION_ENV).toContain(name);
    expect(leaked(f.out.join('\n'))).toEqual([]);
  });

  it('refuses DM_ENV=production and a real provider without an allow list', async () => {
    const api = fakeFetch(() => ({}));
    await expect(
      run(setup({ DM_ENV: 'production' }), ['secrets'], { fetch: api.fetch }),
    ).rejects.toThrow('staging');
    await expect(
      run(setup({ EMAIL_PROVIDER: 'resend' }), ['secrets'], { fetch: api.fetch }),
    ).rejects.toThrow('STAGING_MAIL_ALLOWLIST');
    expect(api.requests).toEqual([]);
  });

  it('sends the Gmail settings and hides the app password when the call fails', async () => {
    const gmail = {
      EMAIL_PROVIDER: 'gmail',
      GMAIL_USER: 'sender@example.org',
      GMAIL_APP_PASSWORD: 'fake-app-password',
      EMAIL_FROM_NAME: 'My DeMolay Bulgaria',
    };
    await expect(run(setup(gmail), ['secrets'])).rejects.toThrow('STAGING_MAIL_ALLOWLIST');

    const listed = { ...gmail, STAGING_MAIL_ALLOWLIST: 'owner@example.org' };
    const api = fakeFetch(() => ({}));
    await run(setup(listed), ['secrets'], { fetch: api.fetch });
    expect(sent(api)).toMatchObject(listed);

    const refusing = () =>
      Promise.resolve(new Response(`bad value ${gmail.GMAIL_APP_PASSWORD}`, { status: 400 }));
    const failure = await run(setup(listed), ['secrets'], { fetch: refusing }).catch(String);
    expect(failure).toContain('***');
    expect(failure).not.toContain(gmail.GMAIL_APP_PASSWORD);
  });

  it('--generate creates only the missing secrets, privately, and prints none', async () => {
    const f = setup({ CRON_SECRET: '', SEND_SMS_HOOK_SECRET: '', SINK_VIEW_TOKEN: '' });
    const api = fakeFetch(() => ({}));
    await run(f, ['secrets', '--generate'], { fetch: api.fetch });
    const body = sent(api);
    expect(body.CRON_SECRET?.length).toBeGreaterThan(30);
    expect(body.SEND_SMS_HOOK_SECRET).toMatch(/^v1,whsec_[A-Za-z0-9+/]{43}=$/);
    expect(body.SCHEDULER_KEY).toBe(SECRETS.SCHEDULER_KEY);
    const file = read(f, '.env.staging.local');
    expect(file).toContain(body.CRON_SECRET);
    expect(file).toContain(body.SINK_VIEW_TOKEN);
    expect(statSync(path.join(f.root, '.env.staging.local')).mode & 0o777).toBe(0o600);
    expect(leaked(f.out.join('\n'), Object.values(body))).toEqual([]);
  });

  it('--generate is refused in a workflow', async () => {
    const f = setup();
    f.env.CI = 'true';
    await expect(run(f, ['secrets', '--generate'])).rejects.toThrow('your machine');
  });

  it('a failed call does not echo the values', async () => {
    const f = setup();
    const api = fakeFetch((r) => new Response(JSON.stringify(r.body), { status: 400 }));
    const error = await run(f, ['secrets'], { fetch: api.fetch }).catch((e: Error) => e);
    expect(error).toBeInstanceOf(Error);
    expect(leaked(String((error as Error).message))).toEqual([]);
  });
});

describe('schedules', () => {
  it('gives apply-schedules the pooler address and the scheduler key only', async () => {
    const f = setup();
    writeFileSync(
      path.join(f.root, 'scripts/apply-schedules.sh'),
      'printf "%s\\n" "$SCHEDULE_PROJECT_URL" "$SCHEDULE_DB_URL" "${CRON_SECRET-unset}" > "$CALLS.env"\n' +
        'echo "key $SCHEDULER_KEY"\n',
    );
    f.env.CRON_SECRET = SECRETS.CRON_SECRET;
    await expect(run(f, ['schedules'])).resolves.toBe(0);
    expect(read(f, 'calls.env').split('\n')).toEqual([
      `https://${REF}.supabase.co`,
      [
        `postgresql://postgres.${REF}`,
        'fake%20db%20p%40ssword@aws-0-eu-central-1.pooler.supabase.com:5432/postgres',
      ].join(':'),
      'unset',
      '',
    ]);
    expect(leaked(f.out.join('\n'))).toEqual([]);
  });

  it('refuses a database address of another project', async () => {
    const f = setup({
      STAGING_DB_URL: `postgresql://postgres.${OTHER_REF}@x.pooler.supabase.com:5432/postgres`,
    });
    await expect(run(f, ['schedules'])).rejects.toThrow('does not belong');
  });
});

describe('gate and status', () => {
  const api = () =>
    fakeFetch((r) => {
      if (r.url.pathname.endsWith('/api-keys')) return apiKeys;
      if (r.url.pathname.endsWith('/functions')) return [{ slug: 'health' }];
      if (r.url.pathname.endsWith('/secrets')) return [{ name: 'CRON_SECRET', value: 'hash' }];
      return new Response('nothing', { status: 404 });
    });

  it('hands the gate its inputs and never prints one of them', async () => {
    const password = 'persona-password-value';
    const f = setup({
      PERSONA_PASSWORDS: JSON.stringify({ 'u-member': { email: 'm@example.org', password } }),
    });
    writeFileSync(
      path.join(f.root, 'scripts/staging-gate.mjs'),
      `import { readFileSync, writeFileSync } from 'node:fs';
const gate = Object.fromEntries(Object.entries(process.env).filter(([k]) => k.startsWith('GATE_')));
writeFileSync(process.env.CALLS + '.gate', JSON.stringify({ gate, token: process.env.SUPABASE_ACCESS_TOKEN ?? null }));
console.log(Object.values(gate).join(' '));
console.error(readFileSync(process.env.GATE_PERSONA_PASSWORDS_FILE, 'utf8'));
`,
    );
    f.env.SUPABASE_ACCESS_TOKEN = SECRETS.SUPABASE_ACCESS_TOKEN;
    // The address check fails here (the fake answers 404), so the gate as a whole fails.
    await expect(run(f, ['gate'], { fetch: api().fetch })).resolves.toBe(1);

    const seen = JSON.parse(read(f, 'calls.gate')) as {
      gate: Record<string, string>;
      token: string | null;
    };
    expect(seen.token).toBeNull();
    expect(seen.gate).toMatchObject({
      GATE_SUPABASE_URL: `https://${REF}.supabase.co`,
      GATE_PUBLISHABLE_KEY: PUBLISHABLE,
      GATE_SERVICE_KEY: SERVICE,
      GATE_FUNCTIONS_URL: `https://${REF}.supabase.co/functions/v1`,
      GATE_APP_ORIGINS: 'https://app.example.org',
      GATE_SINK_TOKEN: SECRETS.SINK_VIEW_TOKEN,
      GATE_CRON_KEY: SECRETS.CRON_SECRET,
    });
    const text = f.out.join('\n');
    expect(leaked(text, [password, ...Object.values(seen.gate)])).toEqual([]);
    expect(text).toContain('gate: FAIL');
  });

  it('status prints names, never values', async () => {
    const f = setup();
    await run(f, ['status'], { fetch: api().fetch });
    const text = f.out.join('\n');
    expect(text).toContain('health');
    expect(text).toContain('CRON_SECRET');
    expect(text).not.toContain('hash');
    expect(text).toContain('Backups');
  });

  it('check reports what is missing without printing values', async () => {
    const f = setup({ SUPABASE_DB_PASSWORD: '' });
    await expect(run(f, ['check'])).resolves.toBe(1);
    expect(f.out.join('\n')).toContain('MISSING SUPABASE_DB_PASSWORD');
    const full = setup();
    await expect(run(full, ['check'], { sql: () => Promise.resolve() })).resolves.toBe(0);
    expect(leaked([...f.out, ...full.out].join('\n'))).toEqual([]);
  });
});

describe('docs/STAGING.md', () => {
  const doc = readFileSync(path.join(repo, 'docs/STAGING.md'), 'utf8');

  it('names every subcommand, and no other', () => {
    for (const command of cli.SUBCOMMANDS) expect(doc).toContain(`scripts/staging.sh ${command}`);
    for (const [, command] of doc.matchAll(/scripts\/staging\.sh ([a-z][a-z-]*)/g)) {
      expect(cli.SUBCOMMANDS).toContain(command);
    }
  });

  it('names every variable the scripts read', () => {
    const names = new Set(lib.KNOWN_ENV);
    for (const file of ['production-gate.sh', 'apply-schedules.sh']) {
      const text = readFileSync(path.join(repo, 'scripts', file), 'utf8');
      for (const [, name] of text.matchAll(/\$\{(PRODUCTION_[A-Z_]+|CRON_SECRET)\b/g)) {
        if (name) names.add(name);
      }
    }
    expect([...names].filter((name) => !doc.includes(name))).toEqual([]);
    expect(doc).not.toMatch(/SCHEDULE_CRON|CRON_KEY=/);
  });
});

describe('deploy-staging.yml', () => {
  const text = readFileSync(path.join(repo, '.github/workflows/deploy-staging.yml'), 'utf8');
  const code = text
    .split('\n')
    .filter((line) => !line.trimStart().startsWith('#'))
    .join('\n');

  it('is manual only, with one input and no ref', () => {
    expect(code).toContain('workflow_dispatch:');
    expect(code).not.toMatch(/pull_request|schedule:|^\s+push:|^\s+ref:/m);
    expect(code.match(/^ {6}[a-z_]+:$/gm)).toEqual(['      what:']);
  });

  it('fails off main before anything else', () => {
    const steps = code.slice(code.indexOf('steps:'));
    expect(steps.indexOf('refs/heads/main')).toBeLessThan(steps.indexOf('uses:'));
    const guard = /run: \|\n([\s\S]*?)\n {6}- uses:/.exec(steps)?.[1] ?? '';
    const status = (ref: string) =>
      spawnSync('bash', ['-c', guard], { env: { GITHUB_REF: ref } }).status;
    expect(status('refs/heads/feature/x')).toBe(1);
    expect(status('refs/heads/main')).toBe(0);
  });

  it('pins actions, reads only, stays in the staging environment and never cancels', () => {
    for (const [, ref] of code.matchAll(/uses: [^@\s]+@(\S+)/g))
      expect(ref).toMatch(/^[0-9a-f]{40}$/);
    expect(code).toMatch(/^permissions:\n {2}contents: read$/m);
    expect(code).toContain('environment: staging');
    expect(code).toContain('cancel-in-progress: false');
    for (const command of [
      'check',
      'apply --confirm',
      'functions',
      'auth-config',
      'schedules',
      'gate',
    ]) {
      expect(code).toContain(`scripts/staging.sh ${command}`);
    }
  });
});
