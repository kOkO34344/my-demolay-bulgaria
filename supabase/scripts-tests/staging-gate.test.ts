/* eslint-disable @typescript-eslint/no-explicit-any, @typescript-eslint/no-unsafe-argument, @typescript-eslint/no-unsafe-assignment, @typescript-eslint/no-unsafe-member-access -- the fake reads whatever the gate sends; each route knows its own fields */
/**
 * The staging gate against a fake project: a small in-memory GoTrue, PostgREST, Storage and functions.
 * Each step is checked to pass on a healthy project and to fail on a broken one, the write steps are
 * refused without the test-environment marker, and no setting or secret reaches the output.
 */
import { spawnSync } from 'node:child_process';
import path from 'node:path';

import { describe, expect, it } from 'vitest';

type Body = any;

const root = path.resolve(import.meta.dirname, '../..');
const script = path.join(root, 'scripts/staging-gate.mjs');

interface Persona {
  id: string;
  email: string;
  password: string;
  status: string;
}

interface Config {
  local: boolean;
  url: string;
  publishableKey: string;
  serviceKey: string;
  functionsUrl: string;
  appOrigins: string[];
  sinkToken: string;
  cronKey: string;
  publicPassword: string;
  personas: Record<string, Persona>;
}

interface Result {
  passed: number;
  failed: number;
  skipped: number;
}

interface Gate {
  loadConfig: (options: {
    local: boolean;
    env: Record<string, string | undefined>;
    read?: (file: string) => string;
  }) => Config;
  runGate: (
    config: Config,
    deps: {
      fetch: typeof fetch;
      sleep: (ms: number) => Promise<void>;
      now: () => number;
      log: (line: string) => void;
    },
  ) => Promise<Result>;
  exitCode: (result: Result) => number;
  personaId: (key: string) => string;
  samplePdf: (pages: number) => Uint8Array;
  noisePng: (side?: number) => Uint8Array;
  scrub: (text: string, secrets: string[]) => string;
}

const gate = (await import(/* @vite-ignore */ script)) as Gate;

const PUBLIC_PASSWORD = 'public-test-password-0001';

function testConfig(local = true): Config {
  const person = (key: string, status = 'active'): Persona => ({
    id: gate.personaId(key),
    email: `${key}@fake.example.org`,
    password: local ? PUBLIC_PASSWORD : `secret-password-of-${key}`,
    status,
  });
  const keys = ['u-member', 'u-parent', 'u-officer', 'u-advisor', 'u-national-officer', 'u-admin'];
  return {
    local,
    url: local ? 'http://127.0.0.1:63321' : 'https://ref0000000000000.supabase.co',
    publishableKey: 'sb_publishable_fake_key_0001',
    serviceKey: 'service-role-fake-key-0001',
    functionsUrl: local
      ? 'http://127.0.0.1:63321/functions/v1'
      : 'https://ref0000000000000.supabase.co/functions/v1',
    appOrigins: ['https://staging.fake.example.org', 'https://other.fake.example.org'],
    sinkToken: 'sink-token-fake-0001',
    cronKey: 'cron-key-fake-0001',
    publicPassword: PUBLIC_PASSWORD,
    personas: Object.fromEntries([
      ...keys.map((key) => [key, person(key)] as const),
      ['u-s11', person('u-s11', 'pending')],
      ['u-s10', person('u-s10', 'suspended')],
    ]),
  };
}

/** What can be broken in the fake. */
type Fault =
  | 'noEnv'
  | 'production'
  | 'ipFollowsHeaders'
  | 'hookOff'
  | 'lockedAreBanned'
  | 'publicPasswordWorks'
  | 'secretaryApproves'
  | 'sessionsKept'
  | 'noPhoneNotification'
  | 'phoneCodesOff'
  | 'textsAnyway'
  | 'recoverSilent'
  | 'chainBroken'
  | 'jobFails'
  | 'ritualFails'
  | 'originalKept'
  | 'corsOpen';

interface User {
  id: string;
  email: string;
  phone: string;
  password: string;
  status: string | null;
  banned: boolean;
  sessions: number;
  createdBy?: string;
}

interface Message {
  id: number;
  channel: 'email' | 'sms';
  to: string;
  subject: string;
  text: string;
}

function fakeProject(config: Config, faults: Fault[] = []) {
  const has = (fault: Fault) => faults.includes(fault);
  const users = new Map<string, User>();
  const messages: Message[] = [];
  const writes: string[] = [];
  const drafts = new Map<string, { input: Record<string, string>; token: string | null }>();
  const invitations = new Map<string, { email: string; approved: boolean; token: string }>();
  const notifications: string[] = [];
  const objects = new Map<string, Uint8Array>();
  const pendingChange = new Map<string, { email?: string; phone?: string; confirmed: number }>();
  const posts = new Map<string, string>();
  let sequence = 0;
  let code = 100_000;
  const next = (prefix: string) => `${prefix}-${++sequence}`;
  const send = (channel: Message['channel'], to: string, text: string, subject = 'message') =>
    messages.push({ id: ++sequence, channel, to, subject, text });
  const sendCode = (channel: Message['channel'], to: string) =>
    send(channel, to, `Your code is ${++code}.`);

  for (const [key, persona] of Object.entries(config.personas)) {
    users.set(persona.id, {
      id: persona.id,
      email: persona.email,
      phone: `+3590000${key.length}`,
      password: persona.password,
      status: persona.status,
      banned: false,
      sessions: 0,
    });
  }
  const byEmail = (email: string) => [...users.values()].find((user) => user.email === email);
  const jwt = (user: User) =>
    `x.${Buffer.from(
      JSON.stringify({ sub: user.id, app_status: user.status, app_member_type: 'active' }),
    ).toString('base64url')}.y`;
  const who = (authorization: string) => {
    const payload = authorization.replace('Bearer ', '').split('.')[1];
    if (!payload) return null;
    const claims = JSON.parse(Buffer.from(payload, 'base64url').toString()) as { sub: string };
    return users.get(claims.sub) ?? null;
  };

  const json = (body: unknown, status = 200, headers: Record<string, string> = {}) =>
    new Response(JSON.stringify(body), { status, headers });
  const session = (user: User) => {
    user.sessions += 1;
    return json({ access_token: jwt(user), refresh_token: `refresh:${user.id}`, user });
  };

  function signIn(body: { email: string; password: string }) {
    const user = byEmail(body.email);
    const wrong =
      !user ||
      (user.password !== body.password &&
        !(has('publicPasswordWorks') && body.password === config.publicPassword));
    if (wrong) return json({ msg: 'Invalid login credentials' }, 400);
    if (has('lockedAreBanned') && (user.status === 'suspended' || user.status === 'expelled')) {
      return json({ error_code: 'user_banned', msg: 'User is banned' }, 400);
    }
    if (!has('hookOff')) {
      if (user.status === null) return json({ msg: 'account_missing' }, 403);
      if (user.status !== 'active') return json({ msg: `account_${user.status}` }, 403);
    }
    return session(user);
  }

  function auth(route: string, method: string, body: Body, authorization: string) {
    if (route.startsWith('token?grant_type=password')) return signIn(body);
    if (route.startsWith('token?grant_type=refresh_token')) {
      const user = users.get(String(body.refresh_token).replace('refresh:', ''));
      return user && !user.banned && (has('sessionsKept') || user.sessions > 0)
        ? session(user)
        : json({ msg: 'revoked' }, 400);
    }
    if (route === 'admin/users' && method === 'POST') {
      writes.push('admin:createUser');
      const id = next('user');
      users.set(id, {
        id,
        email: body.email,
        phone: '',
        password: body.password,
        status: null,
        banned: false,
        sessions: 0,
      });
      return json({ id });
    }
    if (route.startsWith('admin/users/')) {
      const user = users.get(route.slice('admin/users/'.length));
      if (method === 'DELETE') users.delete(user?.id ?? '');
      return json({ id: user?.id, app_metadata: { created_by: user?.createdBy } });
    }
    if (route === 'user') {
      writes.push('auth:user');
      const user = who(authorization);
      if (!user) return json({}, 401);
      const change = body as { email?: string; phone?: string; password?: string };
      if (change.password) user.password = change.password;
      if (change.email) {
        pendingChange.set(user.id, { email: change.email, confirmed: 0 });
        sendCode('email', user.email);
        sendCode('email', change.email);
      }
      if (change.phone) {
        pendingChange.set(user.id, { phone: change.phone, confirmed: 0 });
        sendCode('sms', change.phone);
      }
      return json({ id: user.id });
    }
    if (route === 'verify') {
      if (body.type === 'recovery') return session(byEmail(body.email) as User);
      for (const [id, change] of pendingChange) {
        const user = users.get(id) as User;
        if (body.type === 'phone_change' && change.phone === body.phone) {
          user.phone = change.phone as string;
          if (!has('noPhoneNotification')) notifications.push('notifications.phoneChanged');
          return session(user);
        }
        if (body.type === 'email_change' && change.email && ++change.confirmed === 2) {
          user.email = change.email;
          notifications.push('notifications.emailChanged');
          return session(user);
        }
      }
      return json({});
    }
    if (route === 'recover') {
      if (!has('recoverSilent')) sendCode('email', body.email);
      return json({});
    }
    throw new Error(`unknown auth route ${route}`);
  }

  function rpc(name: string, args: Body, authorization: string) {
    const user = who(authorization);
    switch (name) {
      case 'service_gate_probe': {
        if (has('noEnv')) return json({ message: 'dbCore.errors.forbidden' }, 403);
        const target = users.get(args.p_user_id);
        return json({
          memberStatus: target?.status ?? null,
          bannedUntil: target?.banned ? '2030-01-01T00:00:00Z' : null,
          sessions: has('sessionsKept') ? 1 : target?.sessions && !target.banned ? 1 : 0,
          refreshTokens: 0,
        });
      }
      case 'chapter_list':
        return json([{ isFictional: true }]);
      case 'signup_options':
        return json({ consentVersions: { privacy: '1', terms: '1', photo: '1' } });
      case 'verification_list':
        return json({
          items: [...users.values()]
            .filter((u) => u.status === 'pending')
            .map((u) => ({ userId: u.id, email: u.email })),
        });
    }
    writes.push(`rpc:${name}`);
    switch (name) {
      case 'verification_decide': {
        if (user?.id === config.personas['u-officer']?.id && !has('secretaryApproves')) {
          return json({ message: 'forbidden' }, 403);
        }
        const target = users.get(args.p_user_id);
        if (!target || target.status !== 'pending') return json({}, 404);
        if (args.p_decision === 'approve') target.status = 'active';
        else users.delete(target.id);
        return json({});
      }
      case 'set_member_status': {
        const target = users.get(args.p_user_id) as User;
        target.status = args.p_to;
        target.banned = args.p_to !== 'active';
        if (target.banned && !has('sessionsKept')) target.sessions = 0;
        return json({});
      }
      case 'invitation_create': {
        const id = next('invitation');
        const token = `token${sequence}abc`;
        const input = args.p as unknown as { email: string };
        invitations.set(id, {
          email: input.email,
          approved: user?.id === config.personas['u-admin']?.id,
          token,
        });
        return json({ id, token });
      }
      case 'member_phone_set': {
        if (!has('phoneCodesOff')) return json({}, 403);
        (user as User).phone = args.p_phone as string;
        if (!has('noPhoneNotification')) notifications.push('notifications.phoneChanged');
        return json({ changed: true });
      }
      case 'get_me':
        return json({ private: { email: user?.email, phone: user?.phone } });
      case 'notification_list':
        return json(notifications.map((title) => ({ title })));
      case 'create_post': {
        const id = next('post');
        const input = args.p_input as unknown as { translations: { bg: { title: string } } };
        posts.set(id, input.translations.bg.title);
        return json({ id });
      }
      case 'begin_resource_upload': {
        const id = next('upload');
        return json({ uploadId: id, path: `gate/${id}.pdf` });
      }
      case 'create_resource':
        return json({ id: next('resource') });
      default:
        return json({});
    }
  }

  function signupFunction(body: Body) {
    if (body.action === 'start') {
      const input = body.input as unknown as Record<string, string>;
      const token = (input.invitationToken as string | null) ?? null;
      const invitation = [...invitations.values()].find((i) => i.token === token);
      const id = next('signup');
      drafts.set(id, { input, token });
      sendCode('email', invitation?.email ?? input.email ?? '');
      if (!has('phoneCodesOff') || has('textsAnyway')) sendCode('sms', input.phone ?? '');
      return json({
        signupId: id,
        expiresAt: '2030-01-01T00:00:00Z',
        phoneCode: !has('phoneCodesOff'),
      });
    }
    const draft = drafts.get(body.signupId);
    if (!draft) return json({}, 404);
    const invitation = [...invitations.values()].find((i) => i.token === draft.token);
    const status = invitation?.approved ? 'active' : 'pending';
    const id = next('user');
    users.set(id, {
      id,
      email: invitation?.email ?? draft.input.email ?? '',
      phone: draft.input.phone ?? '',
      password: draft.input.password ?? '',
      status,
      banned: false,
      sessions: 0,
      createdBy: 'signup',
    });
    return json({
      verified: true,
      status: status === 'active' ? 'active' : 'pending_verification',
    });
  }

  function functions(route: string, method: string, body: Body, headers: Record<string, string>) {
    const [name, query] = route.split('?');
    const origin = headers.origin;
    const cors = { 'access-control-expose-headers': 'x-request-id, retry-after' };
    if (origin && !config.appOrigins.includes(origin) && !has('corsOpen')) {
      return json({ error: { key: 'edgeErrors.errors.originNotAllowed' } }, 403);
    }
    const allow = { ...cors, 'access-control-allow-origin': origin ?? '' };
    if (method === 'OPTIONS') return new Response(null, { status: 204, headers: allow });
    switch (name) {
      case 'health':
        return json({
          ok: true,
          env: has('production') ? 'production' : 'staging',
          providers: { email: 'sink', sms: 'sink' },
          clientIpTag: has('ipFollowsHeaders')
            ? (headers['x-forwarded-for'] ?? 'first')
            : 'same-tag',
        });
      case 'dev-sink': {
        if (headers['x-dm-sink-token'] !== config.sinkToken) return json({}, 401);
        const to = new URLSearchParams(query).get('to');
        return json({ items: messages.filter((m) => m.to === to).reverse() });
      }
      case 'signup':
        writes.push('fn:signup');
        return signupFunction(body);
      case 'invitation-email': {
        const invitation = invitations.get(body.invitationId);
        send(
          'email',
          invitation?.email ?? '',
          `Open ${config.appOrigins[0]}/invite/${invitation?.token ?? ''} now`,
        );
        return json({ queued: true });
      }
      case 'send-outbox': {
        const member = config.personas['u-member']?.email ?? '';
        for (const title of posts.values()) send('email', member, `Обява: ${title}`);
        return json({ claimed: 1, sent: 1, capped: false });
      }
      case 'scheduled':
        writes.push(`job:${String(body.job)}`);
        if (has('jobFails') && body.job === 'purge') return json({ ok: false }, 200);
        return json({ job: body.job, ok: true, summary: { chainOk: !has('chainBroken') } });
      case 'resource-download': {
        if (has('ritualFails') && !origin) return json({ error: { key: 'x' } }, 500);
        if (origin) return json({ error: { key: 'edgeErrors.errors.notFound' } }, 404, allow);
        return json({
          url: `${config.url}/storage/v1/object/copy`,
          watermarkedFor: { en: 'Reader', bg: 'Читател' },
        });
      }
      case 'avatar-resize': {
        const copy = 'copy.webp';
        objects.set(copy, new Uint8Array([1]));
        if (!has('originalKept')) objects.delete(body.path);
        return json({ path: copy, width: 512, height: 512 });
      }
      default:
        throw new Error(`unknown function ${name}`);
    }
  }

  const fetcher = (async (input: string, init: RequestInit) => {
    const url = new URL(input);
    const headers = init.headers as Record<string, string>;
    const method = init.method ?? 'GET';
    const isJson = headers['content-type'] === 'application/json';
    const body = (isJson && init.body ? JSON.parse(init.body as string) : {}) as Record<
      string,
      never
    >;
    const rest = `${url.pathname}${url.search}`;
    await Promise.resolve();
    if (rest.startsWith('/auth/v1/')) {
      return auth(rest.slice('/auth/v1/'.length), method, body, headers.authorization ?? '');
    }
    if (rest.startsWith('/rest/v1/rpc/')) {
      return rpc(rest.slice('/rest/v1/rpc/'.length), body, headers.authorization ?? '');
    }
    if (rest.startsWith('/functions/v1/')) {
      return functions(rest.slice('/functions/v1/'.length), method, body, headers);
    }
    if (rest === '/storage/v1/object/copy') {
      return new Response(`%PDF-1.7${'x'.repeat(100_000)}`);
    }
    if (rest.startsWith('/storage/v1/object/')) {
      writes.push(`storage:${method}`);
      const name = rest.slice('/storage/v1/object/'.length).replace(/^(avatars|resources)\/?/, '');
      if (method === 'POST') objects.set(name, init.body as Uint8Array);
      if (method === 'DELETE') {
        for (const prefix of (body.prefixes ?? []) as string[]) objects.delete(prefix);
      }
      if (method === 'GET' && !objects.has(name)) return json({}, 404);
      return json({});
    }
    throw new Error(`unknown url ${rest}`);
  }) as unknown as typeof fetch;

  return { fetcher, writes, users };
}

async function run(faults: Fault[] = [], local = true) {
  const config = testConfig(local);
  const project = fakeProject(config, faults);
  const lines: string[] = [];
  let time = 1_700_000_000_000;
  const result = await gate.runGate(config, {
    fetch: project.fetcher,
    sleep: () => Promise.resolve(),
    now: () => (time += 1),
    log: (line) => lines.push(line),
  });
  return { result, lines, output: lines.join('\n'), config, project };
}

const failedSteps = (lines: string[]) =>
  lines.filter((line) => line.startsWith('FAIL')).map((line) => line.split(':')[0]);

describe('staging gate', () => {
  it('passes every step on a healthy project and removes what it made', async () => {
    const { result, output, project, config } = await run();
    expect(failedSteps(output.split('\n'))).toEqual([]);
    expect(result).toEqual({ passed: 13, failed: 0, skipped: 0 });
    expect(gate.exitCode(result)).toBe(0);
    // Every account the gate made is locked or erased again; the personas are as before.
    const made = [...project.users.values()].filter(
      (user) => !Object.values(config.personas).some((p) => p.id === user.id),
    );
    expect(made.length).toBeGreaterThan(0);
    expect(made.filter((user) => user.status === 'active')).toEqual([]);
    expect(project.writes).toContain('rpc:archive_post');
    expect(project.writes).toContain('rpc:archive_resource');
    expect(project.writes).toContain('storage:DELETE');
  });

  it('passes on staging too, where the preflight and the origin echo are checked', async () => {
    const { result, output } = await run([], false);
    expect(failedSteps(output.split('\n'))).toEqual([]);
    expect(result.failed + result.skipped).toBe(0);
    expect(output).toContain('PASS 12 CORS: 2 origins');
  });

  it('passes on staging without phone codes, as at launch, and saves the number directly', async () => {
    const { result, output, project } = await run(['phoneCodesOff'], false);
    expect(failedSteps(output.split('\n'))).toEqual([]);
    expect(result.failed + result.skipped).toBe(0);
    expect(output).toContain('phone saved without one (phone codes are off)');
    expect(project.writes).toContain('rpc:member_phone_set');
  });

  it('keeps the text messages tested on the local stack', async () => {
    const { output } = await run(['phoneCodesOff']);
    expect(output).toMatch(/FAIL 5 signup and invitations.*npm run stack:prepare/);
  });

  it('fails when a text is sent although the phone codes are off', async () => {
    const { output } = await run(['phoneCodesOff', 'textsAnyway'], false);
    expect(output).toMatch(/FAIL 5 signup and invitations.*a text message was sent/);
  });

  it.each(['noEnv', 'production'] as const)('writes nothing when %s', async (fault) => {
    const { result, output, project } = await run([fault]);
    expect(output).toContain('FAIL 13 data rules');
    expect(output).toContain('SKIP 2 locked accounts');
    expect(output).toContain('SKIP 10 ritual download');
    expect(project.writes).toEqual([]);
    expect(gate.exitCode(result)).toBe(1);
  });

  it('accepts the ban of GoTrue for a suspended or expelled member', async () => {
    const { output } = await run(['lockedAreBanned']);
    expect(output).toContain('PASS 2 locked accounts');
    expect(output).toContain('PASS 3 persona sign-in');
  });

  it('says that an absent env row would be production', async () => {
    const { output } = await run(['noEnv']);
    expect(output).toMatch(/env is absent.*production/);
  });

  it.each<[Fault, string, boolean?]>([
    ['ipFollowsHeaders', 'FAIL 1 health'],
    ['hookOff', 'FAIL 2 locked accounts'],
    ['publicPasswordWorks', 'FAIL 3 persona sign-in', false],
    ['sessionsKept', 'FAIL 4 suspension'],
    ['secretaryApproves', 'FAIL 5 signup and invitations'],
    ['noPhoneNotification', 'FAIL 6 email and phone change'],
    ['recoverSilent', 'FAIL 7 password recovery'],
    ['chainBroken', 'FAIL 8 outbox and audit checkpoint'],
    ['jobFails', 'FAIL 9 jobs'],
    ['ritualFails', 'FAIL 10 ritual download'],
    ['originalKept', 'FAIL 11 avatar resize'],
    ['corsOpen', 'FAIL 12 CORS'],
  ])('fails when %s', async (fault, line, local = true) => {
    const { result, output } = await run([fault], local);
    expect(output).toContain(line);
    expect(gate.exitCode(result)).toBe(1);
  });

  it('tells to lower the ritual limit when a download fails', async () => {
    const { output } = await run(['ritualFails']);
    expect(output).toContain('lower RITUAL_MAX_BYTES');
  });

  it.each([[[] as Fault[]], [['hookOff'] as Fault[]], [['publicPasswordWorks'] as Fault[]]])(
    'prints no setting, key, password or address (%s)',
    async (faults) => {
      const { output, config } = await run(faults, false);
      const secrets = [
        config.url,
        config.serviceKey,
        config.publishableKey,
        config.sinkToken,
        config.cronKey,
        ...config.appOrigins,
        ...Object.values(config.personas).flatMap((p) => [p.email, p.password]),
      ];
      for (const secret of secrets) expect(output).not.toContain(secret);
      expect(output).not.toContain('eyJ');
    },
  );

  it('hides secrets that reach an error message', () => {
    expect(gate.scrub('failed at http://x.example with key-1234', ['http://x.example'])).toBe(
      'failed at [hidden] with key-1234',
    );
    expect(gate.scrub('token eyJhbGciOi.eyJzdWIiOi.c2ln', [])).toBe('token [hidden]');
  });

  it('names missing variables only, and prints no GATE_ value from the command line', () => {
    const result = spawnSync('node', [script], {
      encoding: 'utf8',
      env: {
        PATH: process.env.PATH ?? '',
        GATE_SERVICE_KEY: 'super-secret-value-0001',
        GATE_SUPABASE_URL: 'https://secretref.supabase.co',
      },
    });
    expect(result.status).toBe(2);
    expect(result.stderr).toContain('GATE_CRON_KEY');
    expect(result.stdout + result.stderr).not.toMatch(/super-secret|secretref/);
  });

  it('reads the staging variables and the persona file', () => {
    const passwords = JSON.stringify({ 'u-s10': { email: 's10@fake.example.org', password: 'p' } });
    const config = gate.loadConfig({
      local: false,
      env: {
        GATE_SUPABASE_URL: 'https://ref.supabase.co/',
        GATE_PUBLISHABLE_KEY: 'pk',
        GATE_SERVICE_KEY: 'sk',
        GATE_FUNCTIONS_URL: 'https://ref.supabase.co/functions/v1',
        GATE_APP_ORIGINS: 'https://a.example.org, https://b.example.org',
        GATE_SINK_TOKEN: 'sink',
        GATE_CRON_KEY: 'cron',
        GATE_PERSONA_PASSWORDS_FILE: '/fake/passwords.json',
      },
      read: (file) =>
        file === '/fake/passwords.json'
          ? passwords
          : file.endsWith('personas.json')
            ? JSON.stringify({ personas: [{ key: 'u-s10', status: 'suspended' }] })
            : JSON.stringify({ password: PUBLIC_PASSWORD }),
    });
    expect(config.url).toBe('https://ref.supabase.co');
    expect(config.appOrigins).toEqual(['https://a.example.org', 'https://b.example.org']);
    expect(config.personas['u-s10']).toMatchObject({
      status: 'suspended',
      id: gate.personaId('u-s10'),
    });
  });

  it('refuses --local without a slot or against another machine', () => {
    const read = (file: string) =>
      file.endsWith('stack.env')
        ? 'SUPABASE_URL=https://ref.supabase.co'
        : JSON.stringify({ personas: [], password: 'p' });
    expect(() => gate.loadConfig({ local: true, env: {}, read })).toThrow(/DM_SLOT/);
    expect(() => gate.loadConfig({ local: true, env: { DM_SLOT: '9' }, read })).toThrow(
      /this machine/,
    );
  });

  it('builds a 100 page PDF and a picture of almost 2 MiB', () => {
    const pdf = new TextDecoder().decode(gate.samplePdf(100));
    expect(pdf.startsWith('%PDF-')).toBe(true);
    expect(pdf).toContain('/Count 100');
    const png = gate.noisePng();
    expect(png.length).toBeGreaterThan(1.5 * 1024 * 1024);
    expect(png.length).toBeLessThanOrEqual(2 * 1024 * 1024);
  });
});
