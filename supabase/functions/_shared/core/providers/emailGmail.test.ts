import { describe, expect, it, vi } from 'vitest';

import { assertProductionSafe, missingProviderSecrets, parseConfig } from '../config.ts';
import { MemorySinkStore } from '../sinkStore.ts';
import { buildMessage, encodeWords, gmailEmailProvider } from './emailGmail.ts';
import { createProviders } from './factory.ts';
import { dotStuff, type SmtpConnect, type SmtpSocket } from './smtp.ts';
import type { Fetch } from './types.ts';

const USER = 'sender@example.org';
const PASSWORD = 'abcdefghijklmnop';
const TO = 'member@example.org';
const message = {
  to: TO,
  subject: 'Добре дошъл в DeMolay',
  text: 'Здравейте!\n.точка в началото',
  html: '<p>Здравейте!</p>',
  idempotencyKey: 'outbox:1',
};

type Replies = Partial<
  Record<'greeting' | 'ehlo' | 'auth' | 'mail' | 'rcpt' | 'data' | 'end', string>
>;

/** A scripted SMTP server behind the socket interface. `hang` makes one step never answer. */
function fakeServer(replies: Replies = {}, hang?: keyof Replies) {
  const all = {
    greeting: '220 smtp.example.org ready',
    ehlo: '250-smtp.example.org\r\n250 AUTH PLAIN',
    auth: '235 2.7.0 Accepted',
    mail: '250 2.1.0 OK',
    rcpt: '250 2.1.5 OK',
    data: '354 go ahead',
    end: '250 2.0.0 OK queued',
    ...replies,
  };
  const received: string[] = [];
  let payload = '';
  let inData = false;
  let closed = false;
  const queue: Uint8Array[] = [];
  let wake: (() => void) | undefined;
  const say = (step: keyof Replies) => {
    if (hang === step) return;
    queue.push(new TextEncoder().encode(`${all[step]}\r\n`));
    wake?.();
  };
  const socket: SmtpSocket = {
    async read() {
      while (queue.length === 0) {
        if (closed) return null;
        await new Promise<void>((resolve) => (wake = resolve));
      }
      return queue.shift() ?? null;
    },
    write(data) {
      const text = new TextDecoder().decode(data);
      if (inData) {
        payload += text;
        if (payload.endsWith('\r\n.\r\n')) {
          inData = false;
          say('end');
        }
        return Promise.resolve();
      }
      for (const line of text.split('\r\n').filter(Boolean)) {
        received.push(line);
        if (line.startsWith('EHLO')) say('ehlo');
        else if (line.startsWith('AUTH')) say('auth');
        else if (line.startsWith('MAIL')) say('mail');
        else if (line.startsWith('RCPT')) say('rcpt');
        else if (line === 'DATA') {
          inData = all.data.startsWith('354');
          say('data');
        } else if (line === 'QUIT') queue.push(new TextEncoder().encode('221 bye\r\n'));
      }
      return Promise.resolve();
    },
    close() {
      closed = true;
      wake?.();
    },
  };
  const connect = vi.fn<SmtpConnect>(() => {
    say('greeting');
    return Promise.resolve(socket);
  });
  return { connect, received, payload: () => payload, isClosed: () => closed };
}

const provider = (server: ReturnType<typeof fakeServer>, extra = {}) =>
  gmailEmailProvider(
    { user: USER, appPassword: PASSWORD, fromName: 'My DeMolay Bulgaria' },
    {
      connect: server.connect,
      now: () => new Date('2026-12-23T10:00:00Z'),
      randomId: () => 'id1',
      ...extra,
    },
  );

describe('Gmail provider', () => {
  it('sends over smtp.gmail.com:465 with the whole SMTP conversation', async () => {
    const server = fakeServer();
    const result = await provider(server).send(message);
    expect(result).toEqual({ ok: true, providerId: '<id1@example.org>' });
    expect(server.connect).toHaveBeenCalledWith('smtp.gmail.com', 465);
    expect(server.received.map((line) => line.split(' ')[0])).toEqual([
      'EHLO',
      'AUTH',
      'MAIL',
      'RCPT',
      'DATA',
      'QUIT',
    ]);
    expect(server.received).toContain(`MAIL FROM:<${USER}>`);
    expect(server.received).toContain(`RCPT TO:<${TO}>`);
    expect(server.isClosed()).toBe(true);
  });

  it('puts UTF-8 in encoded headers and base64 parts that decode to the original', async () => {
    const server = fakeServer();
    await provider(server).send({ ...message, headers: { 'Reply-To': 'help@example.org' } });
    const data = server.payload();
    const subject = /Subject: (.*)\r\n(?! )/s.exec(data)?.[1] ?? '';
    expect(subject).toMatch(/^=\?UTF-8\?B\?/);
    const decoded = [...subject.matchAll(/=\?UTF-8\?B\?([^?]+)\?=/g)]
      .map((m) => Buffer.from(m[1] ?? '', 'base64').toString('utf8'))
      .join('');
    expect(decoded).toBe(message.subject);
    expect(data).toContain('Reply-To: help@example.org');
    expect(data).toContain('Message-ID: <id1@example.org>');
    expect(data).toContain('Content-Type: multipart/alternative');
    expect(data).toMatch(
      /From: =\?UTF-8\?B\?[^>]*\?= <sender@example.org>|From: My DeMolay Bulgaria <sender@example.org>/,
    );
    const parts = data.split(/--dm_id1/).slice(1, 3);
    const [text, html] = parts.map((part) =>
      Buffer.from(part.split('\r\n\r\n')[1]?.replace(/\r\n/g, '') ?? '', 'base64').toString('utf8'),
    );
    expect(text).toBe('Здравейте!\r\n.точка в началото');
    expect(html).toBe('<p>Здравейте!</p>');
  });

  it('never exceeds 75 characters in an encoded word', () => {
    const words = encodeWords('Я'.repeat(200)).split('\r\n ');
    expect(words.length).toBeGreaterThan(1);
    for (const word of words) expect(word.length).toBeLessThanOrEqual(75);
  });

  it('dot-stuffs every line that starts with a dot, and the DATA payload is stuffed', async () => {
    expect(dotStuff('a\r\n.b\r\n..c\r\n.')).toBe('a\r\n..b\r\n...c\r\n..');
    expect(dotStuff('.start')).toBe('..start');
    const server = fakeServer();
    await provider(server).send(message);
    const built = buildMessage(
      { user: USER, appPassword: PASSWORD, fromName: 'My DeMolay Bulgaria' },
      message,
      new Date('2026-12-23T10:00:00Z'),
      'id1',
    );
    expect(server.payload()).toBe(`${dotStuff(built.data)}\r\n.\r\n`);
  });

  it('strips every space from the app password before AUTH', async () => {
    const server = fakeServer();
    await gmailEmailProvider(
      { user: USER, appPassword: 'abcd efgh\tijkl mnop ' },
      { connect: server.connect },
    ).send(message);
    const token = server.received.find((line) => line.startsWith('AUTH PLAIN '))?.slice(11) ?? '';
    expect(Buffer.from(token, 'base64').toString()).toBe(`\0${USER}\0${PASSWORD}`);
  });

  it('treats a rejected login as permanent and tells the operator without detail', async () => {
    const log = vi.fn();
    const server = fakeServer({ auth: `535 5.7.8 bad ${PASSWORD} ${TO}` });
    const result = await provider(server, { log }).send(message);
    expect(result).toEqual({
      ok: false,
      error: { class: 'permanent', code: 'smtp_auth_failed', senderFault: true },
    });
    expect(log).toHaveBeenCalledWith('error', 'email_provider_auth_failed', { provider: 'gmail' });
    expect(server.received.some((line) => line.startsWith('MAIL'))).toBe(false);
  });

  it.each([
    ['greeting', { greeting: '421 busy' }],
    ['recipient', { rcpt: '451 try later' }],
    ['end of data', { end: '452 4.2.2 mailbox full' }],
    ['login', { auth: '454 4.7.0 temporary' }],
  ] as const)('treats a 4xx at the %s as transient', async (_, replies) => {
    const result = await provider(fakeServer(replies)).send(message);
    expect(result).toMatchObject({ ok: false, error: { class: 'transient' } });
  });

  it('treats a 5xx recipient rejection as permanent for that message', async () => {
    const result = await provider(fakeServer({ rcpt: '550 5.1.1 no such user' })).send(message);
    expect(result).toEqual({
      ok: false,
      error: { class: 'permanent', code: 'smtp_rcpt_rejected' },
    });
  });

  it('treats a 5xx after the body as permanent', async () => {
    const result = await provider(fakeServer({ end: '554 5.7.0 refused' })).send(message);
    expect(result).toEqual({
      ok: false,
      error: { class: 'permanent', code: 'smtp_message_rejected' },
    });
  });

  it('retries the daily sending limit later instead of failing the message', async () => {
    const result = await provider(
      fakeServer({ end: '550 5.4.5 Daily user sending quota exceeded' }),
    ).send(message);
    expect(result).toEqual({
      ok: false,
      error: {
        class: 'transient',
        code: 'smtp_quota',
        retryAfterSeconds: 3600,
        senderFault: true,
      },
    });
  });

  it('treats a timeout as transient and closes the connection', async () => {
    const server = fakeServer({}, 'ehlo');
    const result = await provider(server, { timeoutMs: 20 }).send(message);
    expect(result).toEqual({ ok: false, error: { class: 'transient', code: 'timeout' } });
    expect(server.isClosed()).toBe(true);
  });

  it('treats a failed connection and a dropped one as transient', async () => {
    const refused = gmailEmailProvider(
      { user: USER, appPassword: PASSWORD },
      { connect: () => Promise.reject(new Error(`${PASSWORD} ${TO}`)) },
    );
    expect(await refused.send(message)).toEqual({
      ok: false,
      error: { class: 'transient', code: 'network', senderFault: true },
    });

    // A connection that never opens is ours to wait for; one that breaks later may be the message's.
    const silent = gmailEmailProvider(
      { user: USER, appPassword: PASSWORD },
      { connect: () => new Promise(() => undefined), timeoutMs: 20 },
    );
    expect(await silent.send(message)).toEqual({
      ok: false,
      error: { class: 'transient', code: 'timeout', senderFault: true },
    });
  });

  it('refuses a recipient that could inject SMTP commands', async () => {
    for (const to of [
      'a@example.org>\r\nRCPT TO:<b@example.org',
      'a b@example.org',
      'ä@example.org',
    ]) {
      const server = fakeServer();
      expect(await provider(server).send({ ...message, to })).toEqual({
        ok: false,
        error: { class: 'permanent', code: 'invalid_recipient' },
      });
      expect(server.connect).not.toHaveBeenCalled();
    }
  });

  it('ignores reserved or malformed custom headers', () => {
    const { data } = buildMessage(
      { user: USER, appPassword: PASSWORD },
      { ...message, headers: { Bcc: 'x@example.org', Subject: 'x', 'Bad Name': 'y' } },
      new Date(0),
      'id1',
    );
    expect(data.match(/^Subject:/gm)).toHaveLength(1);
    expect(data).not.toContain('Bad Name');
  });

  it('keeps secrets, addresses, subjects and bodies out of results and logs', async () => {
    const log = vi.fn();
    const outputs: unknown[] = [];
    for (const replies of [
      {},
      { auth: `535 ${PASSWORD} ${TO}` },
      { rcpt: `550 ${TO} ${message.subject}` },
      { end: `451 ${message.text}` },
    ]) {
      outputs.push(await provider(fakeServer(replies), { log }).send(message));
    }
    const everything = JSON.stringify([outputs, log.mock.calls]);
    for (const secret of [PASSWORD, TO, USER, 'Добре', 'Здравейте']) {
      expect(everything).not.toContain(secret);
    }
  });
});

describe('Gmail configuration', () => {
  const base = {
    APP_ORIGINS: 'https://app.example.org',
    EMAIL_PROVIDER: 'gmail',
    SMS_PROVIDER: 'sink',
    GMAIL_USER: USER,
    GMAIL_APP_PASSWORD: 'abcd efgh ijkl mnop',
  };

  it('strips spaces from the password and reports what is missing', () => {
    const config = parseConfig({ ...base, DM_ENV: 'local' });
    expect(config.GMAIL_APP_PASSWORD).toBe(PASSWORD);
    const bare = parseConfig({ APP_ORIGINS: base.APP_ORIGINS, EMAIL_PROVIDER: 'gmail' });
    expect(missingProviderSecrets(bare)).toEqual(['GMAIL_USER', 'GMAIL_APP_PASSWORD']);
    expect(missingProviderSecrets(parseConfig({ ...base, GMAIL_APP_PASSWORD: '   ' }))).toEqual([
      'GMAIL_APP_PASSWORD',
    ]);
  });

  it('rejects a user that is not one address, naming the variable only', () => {
    expect(() => parseConfig({ ...base, GMAIL_USER: 'a@example.org, b@example.org' })).toThrow(
      'invalid configuration: GMAIL_USER',
    );
  });

  it('refuses a missing secret and a sink in production', () => {
    const production = {
      ...base,
      DM_ENV: 'production',
      CODE_HMAC_PEPPER: 'f',
      CRON_SECRET: 'f',
      SCHEDULER_KEY: 'f',
      SEND_EMAIL_HOOK_SECRET: 'f',
      SEND_SMS_HOOK_SECRET: 'f',
      SMS_PROVIDER: 'twilio',
      TWILIO_ACCOUNT_SID: 'f',
      TWILIO_AUTH_TOKEN: 'f',
      TWILIO_FROM: 'f',
    };
    expect(() => assertProductionSafe(parseConfig(production))).not.toThrow();
    expect(() =>
      assertProductionSafe(parseConfig({ ...production, GMAIL_APP_PASSWORD: '' })),
    ).toThrow('GMAIL_APP_PASSWORD is missing');
    expect(() =>
      assertProductionSafe(parseConfig({ ...production, EMAIL_PROVIDER: 'sink' })),
    ).toThrow('EMAIL_PROVIDER is a sink');
  });

  describe('createProviders', () => {
    const fetch = vi.fn<Fetch>();
    const twilio = {
      SMS_PROVIDER: 'twilio',
      TWILIO_ACCOUNT_SID: 'f',
      TWILIO_AUTH_TOKEN: 'f',
      TWILIO_FROM: 'f',
    };
    const build = (env: Record<string, string>, smtp = fakeServer()) => {
      const store = new MemorySinkStore();
      const providers = createProviders(parseConfig({ ...base, ...twilio, ...env }), {
        fetch,
        smtpConnect: smtp.connect,
        sinkStore: store,
      });
      return { providers, store, smtp };
    };

    it('refuses a sink and a missing password in production, and needs a connection', () => {
      expect(() => build({ DM_ENV: 'production', EMAIL_PROVIDER: 'sink' })).toThrow('sink');
      expect(() => build({ DM_ENV: 'production', GMAIL_APP_PASSWORD: '' })).toThrow(
        'GMAIL_APP_PASSWORD',
      );
      expect(() => createProviders(parseConfig({ ...base, DM_ENV: 'local' }), { fetch })).toThrow(
        'smtp connection',
      );
    });

    it('sends as the Gmail account with the configured display name', async () => {
      const { providers, smtp } = build({ DM_ENV: 'local', EMAIL_FROM_NAME: 'Fondation' });
      expect(await providers.email.send(message)).toMatchObject({ ok: true });
      expect(smtp.payload()).toContain(`<${USER}>`);
      expect(smtp.payload()).not.toContain('no-reply@example.org');
      expect(smtp.payload()).toMatch(/^From: Fondation </m);
    });

    it('in staging reaches Gmail only for listed recipients', async () => {
      const { providers, store, smtp } = build({
        DM_ENV: 'staging',
        STAGING_MAIL_ALLOWLIST: ' Member@Example.org ',
      });
      await providers.email.send(message);
      expect(smtp.connect).toHaveBeenCalledTimes(1);
      await providers.email.send({ ...message, to: 'other@example.org' });
      expect(smtp.connect).toHaveBeenCalledTimes(1);
      expect(store.items).toHaveLength(1);
    });

    it('in staging with an empty list reaches nobody', async () => {
      const { providers, store, smtp } = build({ DM_ENV: 'staging' });
      await providers.email.send(message);
      expect(smtp.connect).not.toHaveBeenCalled();
      expect(store.items).toHaveLength(1);
    });
  });
});
