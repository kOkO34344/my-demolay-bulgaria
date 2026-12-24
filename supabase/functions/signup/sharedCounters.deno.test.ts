/**
 * The counters several functions take from: each has to reach them under one name and one subject, or
 * a limit is not shared. One fake database serves all the senders.
 */
import { assert, assertEquals } from '@std/assert';

import { hmacSha256 } from '../_shared/core/hmac.ts';
import { createProviders } from '../_shared/core/providers/factory.ts';
import { MemorySinkStore } from '../_shared/core/sinkStore.ts';
import type { Config } from '../_shared/core/config.ts';
import { invitationEmailHandler } from '../invitation-email/flow.ts';
import recovery from '../send-email/fixtures/recovery.json' with { type: 'json' };
import { sendEmailHandler } from '../send-email/handler.ts';
import { sendOutboxHandler } from '../send-outbox/handler.ts';
import phoneChange from '../send-sms/fixtures/phone-change.json' with { type: 'json' };
import { sendSmsHandler } from '../send-sms/handler.ts';
import { signupHandler, type SignupService } from './flow.ts';

const NOW = new Date('2026-12-22T19:26:30Z');
const HOOK_KEY = 'test-hook-key';
const ENV = {
  DM_ENV: 'local',
  APP_ORIGINS: 'http://localhost:5010',
  CODE_HMAC_PEPPER: 'test-pepper',
  CRON_SECRET: 'test-cron',
  SEND_EMAIL_HOOK_SECRET: `v1,whsec_${btoa(HOOK_KEY)}`,
  SEND_SMS_HOOK_SECRET: `v1,whsec_${btoa(HOOK_KEY)}`,
};
const UUID = '11111111-1111-4111-8111-111111111111';

/** Records every counter taken; the other functions answer what each sender needs to get there. */
function database() {
  const taken: { kind: string; subject: string }[] = [];
  const answers: Record<string, unknown> = {
    signup_start: { signupId: UUID, expiresAt: '2026-12-22T20:00:00Z' },
    service_phone_verification: true,
    service_member_language: 'en',
    service_invitation_get: {
      id: UUID,
      email: 'invitee@example.org',
      invitedBy: UUID,
      chapterId: UUID,
      chapterName: { en: 'Sofia', bg: 'София' },
      inviterName: { en: 'Ivan', bg: 'Иван' },
      status: 'pending',
      expiresAt: '2027-01-05T10:00:00Z',
      tokenOk: true,
    },
    outbox_claim: [
      {
        id: UUID,
        user_id: UUID,
        category: 'account',
        key: 'dbCore.notifications.accountSuspended',
        params: {},
        attempts: 1,
        email: 'member@example.org',
        language: 'en',
      },
    ],
    outbox_complete: 1,
  };
  const rpc = (name: string, args: Record<string, unknown>) => {
    if (name === 'service_counter_take') {
      taken.push({ kind: args.p_kind as string, subject: args.p_subject as string });
      return Promise.resolve({
        data: { allowed: true, resetsAt: '2026-12-23T00:00:00Z' },
        error: null,
      });
    }
    assert(name in answers, name);
    return Promise.resolve({ data: answers[name], error: null });
  };
  const of = (kind: string) => taken.filter((t) => t.kind === kind).map((t) => t.subject);
  return { rpc, of };
}

const providers = (config: Config) =>
  createProviders(config, { fetch, sinkStore: new MemorySinkStore() });
const write = () => {};

async function post(
  handler: (req: Request) => Promise<Response>,
  body: unknown,
  headers: Record<string, string> = {},
) {
  const response = await handler(
    new Request('http://localhost/', { method: 'POST', headers, body: JSON.stringify(body) }),
  );
  assertEquals(response.status, 200, await response.clone().text());
  await response.body?.cancel();
}

async function hook(handler: (req: Request) => Promise<Response>, payload: unknown) {
  const timestamp = String(Math.floor(NOW.getTime() / 1000));
  const mac = await hmacSha256(HOOK_KEY, `msg_1.${timestamp}.${JSON.stringify(payload)}`);
  await post(handler, payload, {
    'webhook-id': 'msg_1',
    'webhook-timestamp': timestamp,
    'webhook-signature': `v1,${btoa(String.fromCharCode(...mac))}`,
  });
}

const signupStart = (db: ReturnType<typeof database>, phone: string) =>
  post(
    signupHandler(ENV, {
      service: () => db as unknown as SignupService,
      providers,
      write,
    }),
    {
      action: 'start',
      input: {
        memberType: 'active',
        firstName: 'Test',
        lastName: 'Person',
        email: 'new.person@example.org',
        phone,
        birthDate: '2009-05-01',
        chapterId: 'c0a00000-0000-4000-8000-000000000001',
        demId: 'BG-000001',
        childDemId: null,
        password: 'Sup3r-secret-password!',
        consents: { privacy: true, terms: true, photo: false },
        consentVersions: { privacy: '1', terms: '1', photo: '1' },
        invitationToken: null,
        language: 'en',
      },
    },
  );

Deno.test('a signup and the SMS hook count one number under one subject', async () => {
  const db = database();
  await signupStart(db, `+${phoneChange.sms.phone}`);
  await hook(sendSmsHandler(ENV, { rpc: db.rpc, providers, now: () => NOW, write }), phoneChange);
  const subjects = db.of('sms_number');
  assertEquals(subjects.length, 2);
  assertEquals(subjects[0], subjects[1]);
});

Deno.test('the four email senders count the day under one subject', async () => {
  const db = database();
  await signupStart(db, '+359000000900');
  await post(
    invitationEmailHandler(ENV, {
      service: () => db,
      user: () => db,
      verify: () => Promise.resolve({ sub: UUID, role: 'authenticated' }),
      providers,
      write,
    }),
    { invitationId: UUID, token: 'abcdef0123456789abcdef0123456789' },
    { authorization: 'Bearer inviter' },
  );
  await hook(sendEmailHandler(ENV, { rpc: db.rpc, providers, now: () => NOW, write }), recovery);
  await post(
    sendOutboxHandler(
      ENV,
      (config) => ({ database: db, emailProvider: providers(config).email }),
      write,
    ),
    { mode: 'immediate' },
    { 'x-dm-cron-key': 'test-cron' },
  );
  const subjects = db.of('email_day_total');
  assertEquals(subjects.length, 4);
  assertEquals(new Set(subjects).size, 1);
});
