/**
 * A throw-away repository for the staging scripts: an env file, a linked project, fake programs on
 * PATH that record their calls, and a fake `fetch`. Nothing here reaches a network.
 */
import { chmodSync, cpSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

export const repo = path.resolve(import.meta.dirname, '../..');
export const REF = 'abcdefghijklmnopqrst';
export const OTHER_REF = 'zyxwvutsrqponmlkjihg';

export const SECRETS = {
  SUPABASE_ACCESS_TOKEN: 'sbp_fake-access-token-value',
  SUPABASE_DB_PASSWORD: 'fake db p@ssword',
  CODE_HMAC_PEPPER: 'fake-pepper-value-0001',
  CRON_SECRET: 'fake-cron-value-0001',
  SCHEDULER_KEY: 'fake-scheduler-value-0001',
  SINK_VIEW_TOKEN: 'fake-sink-value-0001',
  SEND_EMAIL_HOOK_SECRET: 'fake-email-hook-value',
  SEND_SMS_HOOK_SECRET: 'fake-sms-hook-value',
};
export const PUBLISHABLE = 'fake-publishable-key-value';
export const SERVICE = 'fake-service-key-value';

export const MIGRATIONS = ['20260101000010', '20260101920010'];

export interface Fixture {
  root: string;
  env: Record<string, string | undefined>;
  out: string[];
  io: { out: (line: string) => void; err: (line: string) => void };
  /** Lines `program arg…` of every fake program that ran. */
  calls: () => string[];
}

export function fixture(
  settings: Record<string, string> = {},
  { link = REF }: { link?: string } = {},
): Fixture {
  const root = mkdtempSync(path.join(tmpdir(), 'dm-staging-'));
  const put = (file: string, text: string) => {
    mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
    writeFileSync(path.join(root, file), text);
  };
  const values = {
    STAGING_PROJECT_REF: REF,
    APP_ORIGINS: 'https://app.example.org',
    ...SECRETS,
    ...settings,
  };
  put(
    '.env.staging.local',
    Object.entries(values)
      .map(([name, value]) => `${name}='${value}'`)
      .join('\n') + '\n',
  );
  if (link) put('supabase/.temp/project-ref', link);
  put(
    'supabase/.temp/pooler-url',
    `postgresql://postgres.${link}@aws-0-eu-central-1.pooler.supabase.com:6543/postgres`,
  );
  for (const version of MIGRATIONS) put(`supabase/migrations/${version}_x.sql`, '-- x\n');
  for (const file of ['supabase/config.jsonc', 'apps/member/vercel.json']) {
    mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
    cpSync(path.join(repo, file), path.join(root, file));
  }
  cpSync(
    path.join(repo, 'supabase/fixtures/personas.json'),
    path.join(root, 'supabase/fixtures/personas.json'),
  );
  put('scripts/check-migrations.sh', 'echo check-migrations "$@" >> "$CALLS"\n');

  const bin = path.join(root, 'bin');
  const program = (name: string, body: string) => {
    put(`bin/${name}`, `#!/bin/sh\necho "${name} $*" >> "$CALLS"\n${body}\n`);
    chmodSync(path.join(bin, name), 0o755);
  };
  const list = MIGRATIONS.map((v) => `   ${v} | ${v} | 2026-01-01`).join('\n');
  program(
    'supabase',
    `case "$1 $2" in
  "migration list") printf '  Local | Remote | Time\\n%s\\n' '${list}' ;;
  "link --project-ref") mkdir -p supabase/.temp; printf %s "$3" > supabase/.temp/project-ref ;;
  "db reset") env | grep '^SUPABASE_' ;;
esac`,
  );
  program('npm', ':');
  program('git', 'printf %s "$FAKE_GIT_STATUS"');
  program('psql', 'cat > /dev/null');

  const out: string[] = [];
  return {
    root,
    env: { PATH: `${bin}:${process.env.PATH ?? ''}`, CALLS: path.join(root, 'calls') },
    out,
    io: { out: (line) => out.push(line), err: (line) => out.push(line) },
    calls: () => {
      try {
        return readFileSync(path.join(root, 'calls'), 'utf8').split('\n').filter(Boolean);
      } catch {
        return [];
      }
    },
  };
}

export interface Request {
  method: string;
  url: URL;
  headers: Record<string, string>;
  body: unknown;
}

/** A `fetch` that records each request and answers with what `route` returns. */
export function fakeFetch(route: (request: Request) => unknown) {
  const requests: Request[] = [];
  const send = (input: string | URL, init: RequestInit = {}) => {
    const request: Request = {
      method: init.method ?? 'GET',
      url: new URL(input),
      headers: (init.headers ?? {}) as Record<string, string>,
      body: typeof init.body === 'string' ? (JSON.parse(init.body) as unknown) : undefined,
    };
    requests.push(request);
    const answer = route(request);
    return Promise.resolve(
      answer instanceof Response ? answer : Response.json(answer ?? {}, { status: 200 }),
    );
  };
  return { fetch: send, requests };
}

export const apiKeys = [
  { name: 'anon', type: 'publishable', api_key: PUBLISHABLE },
  { name: 'service_role', type: 'legacy', api_key: SERVICE },
];

/** Every secret of a fixture that must not show up in `text`. */
export function leaked(text: string, more: string[] = []) {
  return [...Object.values(SECRETS), PUBLISHABLE, SERVICE, ...more].filter((s) => text.includes(s));
}

export type Main = (argv: string[], deps: Record<string, unknown>) => Promise<number>;

export async function script<T = { main: Main }>(name: string): Promise<T> {
  return (await import(/* @vite-ignore */ path.join(repo, 'scripts', name))) as T;
}
