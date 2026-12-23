import { assert, assertEquals, assertNotEquals } from '@std/assert';

import {
  signupResendResponseSchema,
  signupStartResponseSchema,
  signupVerifyResponseSchema,
  type SignupFunctionInput,
} from '../../contracts/functions.ts';
import { toHex } from '../_shared/core/hmac.ts';
import { createProviders, type Providers } from '../_shared/core/providers/factory.ts';
import { emailCodeHash, phoneCodeHash, toBytea } from '../_shared/core/signupCodes.ts';
import { MemorySinkStore } from '../_shared/core/sinkStore.ts';
import { signupHandler, start, type SignupService } from './flow.ts';

const PEPPER = 'test-pepper';
const ENV = {
  DM_ENV: 'local',
  APP_ORIGINS: 'http://localhost:5010',
  CODE_HMAC_PEPPER: PEPPER,
  CLIENT_IP_HEADER: 'x-real-ip',
};
const NOW = Date.parse('2027-01-05T10:00:00Z');
const SIGNUP_ID = '11111111-1111-4111-8111-111111111111';

const input: SignupFunctionInput = {
  memberType: 'active',
  firstName: 'Test',
  lastName: 'Person',
  email: '  New.Person@Example.org ',
  phone: ' +359000000900 ',
  birthDate: '2009-05-01',
  chapterId: 'c0a00000-0000-4000-8000-000000000001',
  demId: 'BG-000001',
  childDemId: null,
  password: 'Sup3r-secret-password!',
  consents: { privacy: true, terms: true, photo: false },
  consentVersions: { privacy: '1', terms: '1', photo: '1' },
  invitationToken: null,
  language: 'en',
};

interface Call {
  fn: string;
  args: Record<string, unknown>;
}

interface Draft {
  email: string;
  phone: string;
  password_hash: string;
  language: string;
  emailHash: string;
  phoneHash: string;
  failed: number;
}

interface Options {
  env?: Record<string, string>;
  /** Counter kinds that refuse. */
  refuse?: string[];
  invited?: string | null;
  createError?: string;
  finalizeError?: { code: string; message: string };
  memberWritten?: boolean;
  /** `service_member_exists` fails. */
  memberLookupFails?: boolean;
  /** `getUserById` fails with something other than "not found". */
  userLookupFails?: boolean;
  /** `signup_finalize` waits until the test releases it. */
  holdFinalize?: boolean;
  smsFails?: boolean;
  emailFails?: boolean;
  /** The phone_verification switch in SQL (default on: the existing tests cover SMS on). */
  phoneVerification?: boolean;
  /** The switch flips right after `signup_verify` has answered (the race between it and createUser). */
  flipAfterVerify?: boolean;
}

interface Account {
  email: string;
  phone: string;
  app_metadata: Record<string, unknown>;
}

/** SQL as far as the function can tell: drafts, hash comparison, counters and the GoTrue admin. */
function world(options: Options = {}) {
  const calls: Call[] = [];
  const created: Record<string, unknown>[] = [];
  const deleted: string[] = [];
  /** GoTrue's users and the member rows, by id. */
  const users = new Map<string, Account>();
  const members = new Set<string>();
  const held: (() => void)[] = [];
  const counters = new Map<string, number>();
  let draft: Draft | null = null;
  let phoneSwitch = options.phoneVerification ?? true;
  const sink = new MemorySinkStore();
  const lines: string[] = [];
  const refuse = new Set(options.refuse ?? []);

  const ok = (data: unknown) => Promise.resolve({ data, error: null });
  const fail = (code: string, message: string) =>
    Promise.resolve({ data: null, error: { code, message } });

  const service: SignupService = {
    rpc(fn, args) {
      calls.push({ fn, args });
      switch (fn) {
        case 'service_counter_take': {
          const kind = args.p_kind as string;
          counters.set(kind, (counters.get(kind) ?? 0) + 1);
          return ok({
            allowed: !refuse.has(kind),
            hits: 1,
            max: args.p_max,
            resetsAt: '2027-01-06T00:00:00Z',
          });
        }
        case 'service_phone_verification':
          return ok(phoneSwitch);
        case 'service_invitation_email':
          return ok(options.invited ?? null);
        case 'signup_start': {
          const p = args.p as SignupFunctionInput;
          draft = {
            email: options.invited ?? p.email.trim().toLowerCase(),
            phone: p.phone.trim(),
            password_hash: '$2a$08$fakefakefakefakefakefake',
            language: p.language ?? 'bg',
            emailHash: args.p_email_code_hash as string,
            phoneHash: args.p_phone_code_hash as string,
            failed: 0,
          };
          return ok({ signupId: SIGNUP_ID, expiresAt: '2027-01-05T10:30:00Z' });
        }
        case 'signup_resend':
          if (!draft) return fail('PT404', 'signup.errors.expired');
          draft.emailHash = args.p_email_code_hash as string;
          draft.phoneHash = args.p_phone_code_hash as string;
          draft.failed = 0;
          return ok({ expiresAt: '2027-01-05T10:31:00Z' });
        case 'signup_verify': {
          if (!draft) return fail('PT404', 'signup.errors.expired');
          const emailOk = draft.emailHash === args.p_email_code_hash;
          // SQL ignores the phone hash while the switch is off.
          const mode = phoneSwitch;
          const phoneOk = !mode || draft.phoneHash === args.p_phone_code_hash;
          if (emailOk && phoneOk) {
            if (options.flipAfterVerify) phoneSwitch = !phoneSwitch;
            return ok({ verified: true, phoneVerified: mode });
          }
          draft.failed += 1;
          if (draft.failed >= 5) {
            draft = null;
            return ok({
              verified: false,
              error: 'signup.errors.tooManyAttempts',
              field: null,
              attemptsLeft: 0,
            });
          }
          return ok({
            verified: false,
            error: 'signup.errors.wrongCode',
            field: emailOk ? 'phoneCode' : 'emailCode',
            attemptsLeft: 5 - draft.failed,
          });
        }
        case 'signup_finalize': {
          if (options.finalizeError) {
            return Promise.resolve({ data: null, error: options.finalizeError });
          }
          const finalize = (): Promise<{
            data: unknown;
            error: { code: string; message: string } | null;
          }> => {
            if (!draft) return fail('PT404', 'signup.errors.expired');
            const id = args.p_auth_user_id as string | null;
            if (id && (options.memberWritten ?? true)) members.add(id);
            draft = null;
            return ok({ status: 'pending_verification' });
          };
          if (!options.holdFinalize) return finalize();
          return new Promise<void>((resolve) => held.push(resolve)).then(finalize);
        }
        case 'service_member_exists':
          if (options.memberLookupFails) return fail('08006', 'connection lost');
          return ok(members.has(args.p_user_id as string));
        default:
          throw new Error(`unexpected rpc ${fn}`);
      }
    },
    from: () => ({
      select: () => ({
        eq: () => ({ maybeSingle: () => ok(draft) }),
      }),
    }),
    auth: {
      admin: {
        createUser(attributes) {
          created.push(attributes);
          const refused = (code: string) =>
            Promise.resolve({ data: { user: null }, error: { code } });
          if (options.createError) return refused(options.createError);
          const all = [...users.values()];
          if (all.some((user) => user.email === attributes.email)) return refused('email_exists');
          if (attributes.phone && all.some((user) => user.phone === attributes.phone)) {
            return refused('phone_exists');
          }
          const { id, email, phone = '', app_metadata } = attributes;
          users.set(id, { email, phone, app_metadata });
          return Promise.resolve({ data: { user: { id } }, error: null });
        },
        getUserById(id) {
          if (options.userLookupFails) {
            return Promise.resolve({ data: { user: null }, error: { status: 500 } });
          }
          const user = users.get(id);
          return Promise.resolve(
            user
              ? { data: { user }, error: null }
              : { data: { user: null }, error: { code: 'user_not_found', status: 404 } },
          );
        },
        deleteUser(id) {
          deleted.push(id);
          users.delete(id);
          return Promise.resolve({ error: null });
        },
      },
    },
  };

  const env = { ...ENV, ...options.env };
  const handler = signupHandler(env, {
    service: () => service,
    providers: (config): Providers => {
      const real = createProviders(config, { fetch, sinkStore: sink });
      const broken = {
        send: () =>
          Promise.resolve({
            ok: false as const,
            error: { class: 'transient' as const, code: 'http_500' },
          }),
      };
      return {
        email: options.emailFails ? broken : real.email,
        sms: options.smsFails ? broken : real.sms,
      };
    },
    now: () => NOW,
    write: (line) => lines.push(line),
  });

  async function post(
    body: unknown,
    headers: Record<string, string> = { 'x-real-ip': '192.0.2.1' },
  ) {
    const response = await handler(
      new Request('http://localhost/signup', {
        method: 'POST',
        headers,
        body: typeof body === 'string' ? body : JSON.stringify(body),
      }),
    );
    return { status: response.status, body: await response.json(), response };
  }

  const lastCall = (fn: string) => calls.findLast((call) => call.fn === fn);
  const codes = () => {
    const mail = sink.items.findLast((item) => item.channel === 'email');
    const sms = sink.items.findLast((item) => item.channel === 'sms');
    return {
      emailCode: mail?.text.match(/\b\d{6}\b/)?.[0] as string,
      phoneCode: sms?.text.match(/\b\d{6}\b/)?.[0] as string,
    };
  };
  const verify = (given: { emailCode: string; phoneCode: string } = codes()) =>
    post({ action: 'verify', signupId: SIGNUP_ID, ...given });

  return {
    post,
    verify,
    codes,
    calls,
    created,
    deleted,
    counters,
    sink,
    lines,
    lastCall,
    service,
    draft: () => draft,
    users,
    members,
    held,
  };
}

const startBody = { action: 'start', input };
const other = (code: string) => (code === '000000' ? '111111' : '000000');

Deno.test('start sends both codes and gives SQL only their HMACs', async () => {
  const w = world();
  const { status, body } = await w.post(startBody);
  assertEquals(status, 200);
  signupStartResponseSchema.parse(body);

  const { emailCode, phoneCode } = w.codes();
  const args = w.lastCall('signup_start')!.args;
  assertEquals(args.p, input);
  assertEquals(args.p_ip, '192.0.2.1');
  assertEquals(
    args.p_email_code_hash,
    toBytea(await emailCodeHash(PEPPER, 'new.person@example.org', emailCode)),
  );
  assertEquals(
    args.p_phone_code_hash,
    toBytea(await phoneCodeHash(PEPPER, '+359000000900', phoneCode)),
  );
  assertEquals(toHex(await emailCodeHash(PEPPER, 'a@example.org', '1')).length, 64);

  assertEquals(
    w.sink.items.map((item) => [item.channel, item.to]),
    [
      ['email', 'new.person@example.org'],
      ['sms', '359000000900'],
    ],
  );
  assertEquals(w.sink.items[0]!.subject, 'Your sign-up code');

  // The plaintext codes exist in the messages only.
  const elsewhere = JSON.stringify(w.calls) + w.lines.join('\n') + JSON.stringify(body);
  for (const secret of [emailCode, phoneCode]) assert(!elsewhere.includes(secret));
  for (const secret of ['new.person', '359000000900', 'Sup3r-secret', '192.0.2.1']) {
    assert(!w.lines.join('\n').includes(secret), secret);
  }
  // Counter subjects are keyed hashes, and SQL validated before any counter was taken.
  for (const call of w.calls.filter((c) => c.fn === 'service_counter_take')) {
    assert(/^[0-9a-f]{64}$/.test(call.args.p_subject as string));
  }
  assertEquals(
    w.calls.map((call) => (call.fn === 'service_counter_take' ? call.args.p_kind : call.fn)),
    [
      'fn_ip',
      'signup_start',
      'service_phone_verification',
      'sms_number',
      'sms_ip_day',
      'sms_day_signup',
      'email_day_total',
    ],
  );
  assertEquals(body.phoneCode, true);
});

Deno.test(
  'with the phone switch off start sends the email code only and takes no SMS counter',
  async () => {
    const w = world({ phoneVerification: false, env: { SMS_PROVIDER: 'none' } });
    const { status, body } = await w.post(startBody);
    assertEquals(status, 200);
    signupStartResponseSchema.parse(body);
    assertEquals(body.phoneCode, false);
    assertEquals(
      w.sink.items.map((item) => item.channel),
      ['email'],
    );
    assertEquals(
      w.calls.map((call) => (call.fn === 'service_counter_take' ? call.args.p_kind : call.fn)),
      ['fn_ip', 'signup_start', 'service_phone_verification', 'email_day_total'],
    );
    // The kill switch for texts does not touch an email-only signup.
    const killed = world({
      phoneVerification: false,
      env: { SMS_PROVIDER: 'none', SMS_ENABLED: 'false' },
    });
    assertEquals((await killed.post(startBody)).status, 200);
  },
);

Deno.test('with the phone switch off resend sends the email code only', async () => {
  const w = world({ phoneVerification: false, env: { SMS_PROVIDER: 'none' } });
  await w.post(startBody);
  const { status, body } = await w.post({ action: 'resend', signupId: SIGNUP_ID });
  assertEquals(status, 200);
  signupResendResponseSchema.parse(body);
  assertEquals(body.phoneCode, false);
  assertEquals(
    w.sink.items.map((item) => item.channel),
    ['email', 'email'],
  );
});

Deno.test(
  'with the phone switch off verify needs the email code and gives GoTrue no phone',
  async () => {
    const w = world({ phoneVerification: false, env: { SMS_PROVIDER: 'none' } });
    await w.post(startBody);
    const { emailCode } = w.codes();
    const { status, body } = await w.post({ action: 'verify', signupId: SIGNUP_ID, emailCode });
    assertEquals(status, 200);
    assertEquals(body, { verified: true, status: 'pending_verification' });
    assertEquals(w.created.length, 1);
    assertEquals('phone' in w.created[0]!, false);
    assertEquals('phone_confirm' in w.created[0]!, false);
    assertEquals(w.created[0]!.email_confirm, true);
  },
);

Deno.test('verify follows the mode SQL applied, not a switch that flipped since', async () => {
  const off = world({
    phoneVerification: false,
    flipAfterVerify: true,
    env: { SMS_PROVIDER: 'none' },
  });
  await off.post(startBody);
  await off.post({ action: 'verify', signupId: SIGNUP_ID, emailCode: off.codes().emailCode });
  assertEquals('phone' in off.created[0]!, false);
  const on = world({ flipAfterVerify: true });
  await on.post(startBody);
  await on.verify();
  assertEquals(on.created[0]!.phone, '+359000000900');
  assertEquals(on.created[0]!.phone_confirm, true);
});

Deno.test('with the phone switch on verify confirms the phone with GoTrue', async () => {
  const w = world();
  await w.post(startBody);
  const { status } = await w.verify();
  assertEquals(status, 200);
  assertEquals(w.created[0]!.phone, '+359000000900');
  assertEquals(w.created[0]!.phone_confirm, true);
});

Deno.test('the p argument keeps every key of the parsed input, also a later one', async () => {
  const w = world();
  const extended = { ...input, parentEmail: 'parent@example.org' } as SignupFunctionInput;
  const config = { SMS_ENABLED: false } as never;
  await start(
    {
      config,
      pepper: PEPPER,
      service: w.service,
      providers: undefined as never,
      ip: null,
      log: { info() {}, warn() {}, error() {} },
      now: () => NOW,
    },
    extended,
    'en',
  ).catch(() => undefined);
  assertEquals(w.lastCall('signup_start')!.args.p, extended);
});

Deno.test('the language is the input, else Accept-Language, else Bulgarian', async () => {
  const { language: _, ...plain } = input;
  for (const [header, subject] of [
    ['en-GB,en;q=0.9', 'Your sign-up code'],
    ['fr-FR', null],
    ['', null],
  ] as const) {
    const w = world();
    await w.post({ action: 'start', input: plain }, header ? { 'accept-language': header } : {});
    const sent = w.sink.items[0]!.subject;
    if (subject) assertEquals(sent, subject);
    else assertNotEquals(sent, 'Your sign-up code');
  }
});

Deno.test('with an invitation the codes go to, and are bound to, its address', async () => {
  const w = world({ invited: 'invited@example.org' });
  const invitation = { ...input, invitationToken: 'token-of-the-invitation' };
  assertEquals((await w.post({ action: 'start', input: invitation })).status, 200);
  assertEquals(w.sink.items[0]!.to, 'invited@example.org');
  assertEquals(w.lastCall('service_invitation_email')!.args.p_token, 'token-of-the-invitation');
  assertEquals(
    w.lastCall('signup_start')!.args.p_email_code_hash,
    toBytea(await emailCodeHash(PEPPER, 'invited@example.org', w.codes().emailCode)),
  );
  assertEquals((await w.verify()).body.verified, true);
});

Deno.test('resend makes new codes for the draft, in its language', async () => {
  const w = world();
  await w.post(startBody);
  const first = w.codes();
  const answer = await w.post({ action: 'resend', signupId: SIGNUP_ID });
  assertEquals(answer.status, 200);
  signupResendResponseSchema.parse(answer.body);
  assertEquals(w.sink.items.length, 4);
  assertEquals(w.sink.items[2]!.subject, 'Your sign-up code');
  assertNotEquals(w.sink.items[0]!.meta.idempotencyKey, w.sink.items[2]!.meta.idempotencyKey);
  assertEquals((await w.verify(w.codes())).body.verified, true);
  assert(first.emailCode.length === 6);
});

Deno.test('resend and verify of an unknown signup get SQL’s answer', async () => {
  const w = world();
  for (const body of [
    { action: 'resend', signupId: SIGNUP_ID },
    { action: 'verify', signupId: SIGNUP_ID, emailCode: '123456', phoneCode: '123456' },
  ]) {
    const answer = await w.post(body);
    assertEquals(answer.status, 404);
    assertEquals(answer.body.error.key, 'signup.errors.expired');
  }
  assertEquals(w.created.length, 0);
});

Deno.test('a right code creates the user from the stored hash and finalizes', async () => {
  const w = world();
  await w.post(startBody);
  const answer = await w.verify();
  assertEquals(answer.body, { verified: true, status: 'pending_verification' });
  signupVerifyResponseSchema.parse(answer.body);
  assertEquals(w.created, [
    {
      id: SIGNUP_ID,
      email: 'new.person@example.org',
      phone: '+359000000900',
      password_hash: '$2a$08$fakefakefakefakefakefake',
      email_confirm: true,
      phone_confirm: true,
      app_metadata: { created_by: 'signup' },
    },
  ]);
  assertEquals(w.lastCall('signup_finalize')!.args.p_auth_user_id, SIGNUP_ID);
  assertEquals(w.deleted, []);
});

Deno.test('wrong codes are SQL’s answer, five of them end the draft', async () => {
  const w = world();
  await w.post(startBody);
  const { emailCode, phoneCode } = w.codes();
  const wrong = { emailCode: other(emailCode), phoneCode };
  const first = await w.verify(wrong);
  assertEquals(first.status, 200);
  assertEquals(first.body, {
    verified: false,
    error: 'signup.errors.wrongCode',
    field: 'emailCode',
    attemptsLeft: 4,
  });
  for (let i = 0; i < 3; i += 1) await w.verify(wrong);
  assertEquals((await w.verify(wrong)).body.error, 'signup.errors.tooManyAttempts');
  assertEquals((await w.verify({ emailCode, phoneCode })).status, 404);
  assertEquals(w.created, []);
});

Deno.test('an existing address at GoTrue answers the same and writes no user', async () => {
  for (const createError of ['email_exists', 'phone_exists']) {
    const w = world({ createError });
    await w.post(startBody);
    assertEquals((await w.verify()).body, { verified: true, status: 'pending_verification' });
    assertEquals(w.lastCall('signup_finalize')!.args.p_auth_user_id, null);
    assertEquals(w.deleted, []);
  }
});

Deno.test('another GoTrue failure is a server error and finalizes nothing', async () => {
  const w = world({ createError: 'unexpected_failure' });
  await w.post(startBody);
  assertEquals((await w.verify()).status, 500);
  assertEquals(w.lastCall('signup_finalize'), undefined);
});

Deno.test('a user without a member row is deleted again', async () => {
  const w = world({ memberWritten: false });
  await w.post(startBody);
  assertEquals((await w.verify()).body.verified, true);
  assertEquals(w.deleted, [SIGNUP_ID]);
});

Deno.test('a failed finalize deletes the user and passes SQL’s error on', async () => {
  const w = world({
    finalizeError: { code: 'PT422', message: 'invitations.errors.invalidLink' },
  });
  await w.post(startBody);
  const answer = await w.verify();
  assertEquals(answer.status, 422);
  assertEquals(answer.body.error.key, 'invitations.errors.invalidLink');
  assertEquals(w.deleted, [SIGNUP_ID]);
});

async function until(done: () => boolean) {
  for (let i = 0; i < 1000 && !done(); i += 1) await new Promise((resolve) => setTimeout(resolve));
  assert(done());
}

Deno.test('two overlapping verifies leave one user and one member, in either order', async () => {
  for (const order of [
    [0, 1],
    [1, 0],
  ]) {
    const w = world({ holdFinalize: true });
    await w.post(startBody);
    const codes = w.codes();
    // Both are past `createUser` before either finalizes.
    const first = w.verify(codes);
    await until(() => w.held.length === 1);
    const second = w.verify(codes);
    await until(() => w.held.length === 2);
    const answers = [first, second];
    for (const index of order) {
      w.held[index]!();
      await answers[index];
    }
    assertEquals((await answers[order[0]!]!).body, {
      verified: true,
      status: 'pending_verification',
    });
    // The later one finds the draft gone and takes nothing away.
    assertEquals((await answers[order[1]!]!).body.error.key, 'signup.errors.expired');
    assertEquals([...w.users.keys()], [SIGNUP_ID]);
    assertEquals([...w.members], [SIGNUP_ID]);
    assertEquals(w.deleted, []);
    const finalized = w.calls.filter((call) => call.fn === 'signup_finalize');
    assertEquals(
      finalized.map((call) => call.args.p_auth_user_id),
      [SIGNUP_ID, SIGNUP_ID],
    );
  }
});

/** The user an earlier `verify` made before its process died: the draft is still there. */
const leftBehind = (id: string, createdBy: string): [string, Account] => [
  id,
  {
    email: 'new.person@example.org',
    phone: '+359000000900',
    app_metadata: { created_by: createdBy },
  },
];

Deno.test('a retry after a crash finalizes with the user already made', async () => {
  const w = world();
  await w.post(startBody);
  w.users.set(...leftBehind(SIGNUP_ID, 'signup'));
  assertEquals((await w.verify()).body, { verified: true, status: 'pending_verification' });
  assertEquals(w.lastCall('signup_finalize')!.args.p_auth_user_id, SIGNUP_ID);
  assertEquals([...w.members], [SIGNUP_ID]);
  assertEquals(w.deleted, []);
});

Deno.test('an address of another account gets no user and the same answer', async () => {
  for (const [id, createdBy] of [
    ['99999999-9999-4999-8999-999999999999', 'signup'],
    [SIGNUP_ID, 'admin'],
  ] as const) {
    const w = world();
    await w.post(startBody);
    w.users.set(...leftBehind(id, createdBy));
    assertEquals((await w.verify()).body, { verified: true, status: 'pending_verification' });
    assertEquals(w.lastCall('signup_finalize')!.args.p_auth_user_id, null);
    assertEquals(w.members.size, 0);
    assertEquals(w.deleted, []);
  }
});

Deno.test('a failed user lookup is a server error and keeps the draft', async () => {
  const w = world({ userLookupFails: true });
  await w.post(startBody);
  w.users.set(...leftBehind(SIGNUP_ID, 'signup'));
  assertEquals((await w.verify()).status, 500);
  assertEquals(w.lastCall('signup_finalize'), undefined);
  assert(w.draft());
});

Deno.test('a failed finalize keeps the user when the member lookup fails too', async () => {
  const w = world({
    finalizeError: { code: 'PT422', message: 'invitations.errors.invalidLink' },
    memberLookupFails: true,
  });
  await w.post(startBody);
  assertEquals((await w.verify()).status, 422);
  assertEquals(w.deleted, []);
});

Deno.test('a refused counter or the kill switch sends nothing and keeps the draft', async () => {
  const cases = [
    { refuse: ['sms_number'], key: 'edgeErrors.errors.rateLimited' },
    { refuse: ['sms_ip_day'], key: 'edgeErrors.errors.rateLimited' },
    { refuse: ['sms_day_signup'], key: 'edgeErrors.errors.smsBudget' },
    { refuse: ['email_day_total'], key: 'edgeErrors.errors.rateLimited' },
    { env: { SMS_ENABLED: 'false' }, key: 'edgeErrors.errors.smsBudget' },
  ];
  for (const { key, ...options } of cases) {
    const w = world(options);
    const answer = await w.post(startBody);
    assertEquals(answer.status, 429);
    assertEquals(answer.body.error.key, key);
    if (options.refuse) assertEquals(answer.body.error.retryAfterSeconds, 14 * 3600);
    assertEquals(w.sink.items.length, 0, key);
    assert(w.draft());
  }
});

Deno.test('the per-IP function limit stops before SQL', async () => {
  const w = world({ refuse: ['fn_ip'] });
  assertEquals((await w.post(startBody)).status, 429);
  assertEquals(w.lastCall('signup_start'), undefined);
});

Deno.test('a failed SMS after a sent email is completed by resend', async () => {
  const options: Options = { smsFails: true };
  const w = world(options);
  const failed = await w.post(startBody);
  assertEquals(failed.status, 503);
  assertEquals(failed.body.error.key, 'edgeErrors.errors.deliveryFailed');
  assertEquals(
    w.sink.items.map((item) => item.channel),
    ['email'],
  );
  assert(w.draft());

  options.smsFails = false;
  assertEquals((await w.post({ action: 'resend', signupId: SIGNUP_ID })).status, 200);
  assertEquals(w.counters.get('email_day_total'), 2);
  assertEquals((await w.verify()).body.verified, true);
});

Deno.test('a failed email sends no SMS', async () => {
  const w = world({ emailFails: true });
  assertEquals((await w.post(startBody)).status, 503);
  assertEquals(w.sink.items.length, 0);
});

Deno.test('a forged forwarded-for entry does not change the IP bucket', async () => {
  const subjects = async (forged: string) => {
    const w = world();
    await w.post(startBody, { 'x-forwarded-for': forged, 'x-real-ip': '192.0.2.1' });
    return w.calls.filter((c) => c.args.p_kind === 'fn_ip').map((c) => c.args.p_subject);
  };
  assertEquals(await subjects('203.0.113.1'), await subjects('203.0.113.2'));
});

Deno.test('without a trustworthy address no IP limit applies and nothing is shared', async () => {
  const w = world();
  for (let i = 0; i < 150; i += 1) {
    const person = { ...input, email: `person${i}@example.org` };
    const answer = await w.post(
      { action: 'start', input: person },
      { 'x-forwarded-for': '203.0.113.9' },
    );
    assertEquals(answer.status, 200);
  }
  const starts = w.calls.filter((call) => call.fn === 'signup_start');
  assertEquals(starts.length, 150);
  assert(starts.every((call) => call.args.p_ip === null));
  assertEquals(w.counters.has('fn_ip'), false);
  assertEquals(w.counters.has('sms_ip_day'), false);
});

Deno.test('a malformed or large body reaches nothing', async () => {
  const w = world();
  for (const body of [
    'not json',
    { action: 'other' },
    { action: 'start', input: { ...input, role: 'admin' } },
    { action: 'verify', signupId: SIGNUP_ID, emailCode: '', phoneCode: '123456' },
  ]) {
    assertEquals((await w.post(body)).status, 422);
  }
  const large = { action: 'start', input: { ...input, firstName: 'a'.repeat(70_000) } };
  assertEquals((await w.post(large)).status, 413);
  assertEquals(w.calls, []);
});

Deno.test('missing configuration or a sink in production answers notConfigured', async () => {
  const broken: Record<string, string>[] = [
    { CODE_HMAC_PEPPER: '' },
    { DM_ENV: 'production' },
    { APP_ORIGINS: '' },
  ];
  for (const env of broken) {
    const w = world({ env });
    const answer = await w.post(startBody);
    assertEquals(answer.status, 503);
    assertEquals(answer.body.error.key, 'edgeErrors.errors.notConfigured');
    assertEquals(w.calls, []);
  }
});
