/**
 * What the integration tests of the functions (supabase/functions/tests) share: the running stack of
 * `DM_SLOT`, its accounts, the message sink and the database itself. Without a stack the test files
 * skip themselves. It lives outside the functions folder, which Deno type-checks.
 */
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';

import pg from 'pg';

export const root = path.resolve(import.meta.dirname, '../..');
const slot = process.env.DM_SLOT ?? '';
const dir = path.join(root, '.db-slots', slot);
const read = (file: string) => readFileSync(file, 'utf8');

export const envFile = (file: string): Record<string, string> =>
  Object.fromEntries(
    read(file)
      .split('\n')
      .map((line) => /^([A-Z0-9_]+)=(.*)$/.exec(line))
      .filter((match) => match !== null)
      .map((match) => [match[1] ?? '', (match[2] ?? '').replace(/^"(.*)"$/, '$1')]),
  );

const stack =
  slot && existsSync(path.join(dir, 'stack.env')) ? envFile(path.join(dir, 'stack.env')) : null;

export const running =
  stack !== null &&
  (await fetch(`${stack.SUPABASE_URL}/functions/v1/health`).then(
    (response) => response.ok,
    () => false,
  ));

if (!running) {
  console.warn(
    'No running stack: export DM_SLOT=9 DM_STACK=full, scripts/db-slot.sh up, reset, npm run stack:prepare.',
  );
}

export const slotNumber = slot;
export const url = stack?.SUPABASE_URL ?? '';
export const anonKey = stack?.SUPABASE_ANON_KEY ?? '';
export const serviceKey = stack?.SUPABASE_SERVICE_ROLE_KEY ?? '';
export const databaseUrl = stack?.DATABASE_URL ?? '';

/** The fake settings the slot's functions run with (supabase/functions/.env.example). */
export const local = envFile(path.join(root, 'supabase/functions/.env.example'));
export const appOrigins = [5000 + Number(slot)].flatMap((port) => [
  `http://localhost:${port}`,
  `http://127.0.0.1:${port}`,
]);

export const CHAPTER_1 = 'c0a00000-0000-4000-8000-000000000001';
export const PASSWORD = 'Strong!Pass2026';

interface Persona {
  id: string;
  email: string;
}

const personas = (): Record<string, Persona> =>
  JSON.parse(read(path.join(dir, 'personas.json'))) as Record<string, Persona>;

export function persona(key: string): Persona {
  const found = personas()[key];
  if (!found) throw new Error(`unknown persona ${key}`);
  return found;
}

const password = (): string =>
  (
    JSON.parse(read(path.join(root, 'supabase/fixtures/e2e-credentials.json'))) as {
      password: string;
    }
  ).password;

export interface Answer<T = Record<string, unknown>> {
  status: number;
  headers: Headers;
  body: T;
}

interface CallOptions {
  method?: string;
  token?: string;
  apikey?: string;
  headers?: Record<string, string>;
  body?: unknown;
}

async function call<T>(target: string, options: CallOptions = {}): Promise<Answer<T>> {
  const apikey = options.apikey ?? anonKey;
  const response = await fetch(`${url}${target}`, {
    method: options.method ?? (options.body === undefined ? 'GET' : 'POST'),
    headers: {
      apikey,
      authorization: `Bearer ${options.token ?? apikey}`,
      ...(options.body !== undefined && { 'content-type': 'application/json' }),
      ...options.headers,
    },
    ...(options.body !== undefined && { body: JSON.stringify(options.body) }),
  });
  const text = await response.text();
  let body: unknown;
  try {
    body = text ? JSON.parse(text) : null;
  } catch {
    body = text;
  }
  return { status: response.status, headers: response.headers, body: body as T };
}

export const fn = <T = Record<string, unknown>>(name: string, options?: CallOptions) =>
  call<T>(`/functions/v1/${name}`, options);
export const authApi = <T = Record<string, unknown>>(route: string, options?: CallOptions) =>
  call<T>(`/auth/v1/${route}`, options);
export const rest = <T = Record<string, unknown>>(name: string, options?: CallOptions) =>
  call<T>(`/rest/v1/rpc/${name}`, { body: {}, ...options });

export async function rpc<T = Record<string, unknown>>(
  name: string,
  args: Record<string, unknown>,
  token?: string,
): Promise<T> {
  const answer = await rest<T>(name, { body: args, token });
  if (answer.status >= 300)
    throw new Error(`${name}: ${answer.status} ${JSON.stringify(answer.body)}`);
  return answer.body;
}

export async function signIn(email: string, secret: string = password()) {
  return authApi<{ access_token: string; msg?: string }>('token?grant_type=password', {
    body: { email, password: secret },
  });
}

export async function tokenOf(key: string): Promise<string> {
  const { status, body } = await signIn(persona(key).email);
  if (status !== 200) throw new Error(`sign-in of ${key}: ${status}`);
  return body.access_token;
}

export interface Message {
  id: number;
  channel: 'email' | 'sms';
  to: string;
  subject: string | null;
  text: string;
}

/** Newest first. */
export async function sink(to: string): Promise<Message[]> {
  const answer = await fn<{ items: Message[] }>(`dev-sink?to=${encodeURIComponent(to)}&limit=100`, {
    headers: { 'x-dm-sink-token': local.SINK_VIEW_TOKEN ?? '' },
  });
  if (answer.status !== 200) throw new Error(`dev-sink: ${answer.status}`);
  return answer.body.items;
}

export const newestId = async (to: string) => (await sink(to))[0]?.id ?? 0;
export const codeOf = (item?: Message) => /(?<!\d)\d{6}(?!\d)/.exec(item?.text ?? '')?.[0] ?? '';

/** Runs `use` on a direct connection as the database owner. */
export async function withDatabase<T>(use: (client: pg.Client) => Promise<T>): Promise<T> {
  const client = new pg.Client({ connectionString: databaseUrl });
  await client.connect();
  try {
    return await use(client);
  } finally {
    await client.end();
  }
}

export const query = <T extends pg.QueryResultRow>(sql: string, values: unknown[] = []) =>
  withDatabase(async (client) => (await client.query<T>(sql, values)).rows);

/**
 * Forgets the hits of the rate limits and budgets (per address, per day), which one machine reaches
 * after a few signups and which would otherwise make a second run fail.
 */
export async function resetLimits(): Promise<void> {
  await query('delete from public.service_counters; delete from public.rate_limits');
}

let counter = 0;
const run = Date.now().toString(36);

export interface Applicant {
  firstName: string;
  lastName: string;
  email: string;
  phone: string;
  demId: string;
  birthDate: string;
}

/** A new fictional person. The phone is outside the test-OTP pool. */
export function applicant(label: string): Applicant {
  counter += 1;
  return {
    firstName: 'Test',
    lastName: `${label}${counter}`,
    email: `fn-${run}-${counter}@example.org`,
    phone: `+3590003${String(Math.floor(Math.random() * 100_000)).padStart(5, '0')}`,
    demId: `DEM-FN-${run.toUpperCase()}-${counter}`,
    birthDate: `${new Date().getUTCFullYear() - 19}-03-20`,
  };
}

export async function signupInput(person: Applicant, overrides: Record<string, unknown> = {}) {
  const options = await rpc<{ consentVersions: unknown }>('signup_options', {});
  return {
    memberType: 'active',
    firstName: person.firstName,
    lastName: person.lastName,
    email: person.email,
    phone: person.phone,
    birthDate: person.birthDate,
    chapterId: CHAPTER_1,
    demId: person.demId,
    childDemId: null,
    password: PASSWORD,
    consents: { privacy: true, terms: true, photo: false },
    consentVersions: options.consentVersions,
    invitationToken: null,
    language: 'en',
    ...overrides,
  };
}
