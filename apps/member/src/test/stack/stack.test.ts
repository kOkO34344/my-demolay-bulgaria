import { describe, expect, it } from 'vitest';
import path from 'node:path';
import { codeIn } from './mail';
import { createPhonePool } from './phonePool';
import { parseEnvFile, toStackEnv } from './env';

const root = path.resolve(import.meta.dirname, '../../../../..');
const libPath = path.join(root, 'scripts/lib/stack.mjs');

interface StackLib {
  loadStackEnv: (
    slot: number,
    deps?: { run?: (slot: number, args: string[]) => string },
  ) => Record<string, string>;
  parseSlot: (value: unknown) => number;
  StackError: new (message: string, code?: number) => Error & { code: number };
}
const lib = async () => (await import(/* @vite-ignore */ libPath)) as StackLib;

const goodEnv = [
  'SUPABASE_URL=http://127.0.0.1:63321',
  'SUPABASE_ANON_KEY=sb_publishable_local',
  'SUPABASE_SERVICE_ROLE_KEY=sb_secret_local',
  'MAIL_URL=http://127.0.0.1:63324',
  '',
].join('\n');

describe('env file parsing', () => {
  it('reads plain and quoted values and skips noise', () => {
    expect(parseEnvFile('# c\nA=1\nB="two words"\n\nC=\'x\'\nbad line')).toEqual({
      A: '1',
      B: 'two words',
      C: 'x',
    });
  });

  it('requires every key and refuses a non-local host', () => {
    const complete = {
      ...parseEnvFile(goodEnv),
      DATABASE_URL: 'postgresql://postgres:postgres@127.0.0.1:63322/postgres',
      E2E_PORT: '5009',
    };
    expect(toStackEnv(complete).E2E_PORT).toBe('5009');
    expect(() => toStackEnv({ ...complete, E2E_PORT: '' })).toThrow(/E2E_PORT/);
    expect(() => toStackEnv({ ...complete, SUPABASE_URL: 'https://abc.supabase.co' })).toThrow(
      /not local/,
    );
  });
});

describe('mail code extraction', () => {
  it('finds the first 6-digit group and ignores longer numbers', () => {
    const mail = {
      Subject: 'Your password reset code',
      Text: 'Order 12345678 ...\nYour code:\n\n481516\n\nValid for 60 minutes.\nВашият код: 234234',
    };
    expect(codeIn(mail)).toBe('481516');
    expect(() => codeIn({ Text: 'no code 12345', Subject: '' })).toThrow(/no 6-digit code/);
  });
});

describe('test phone pool', () => {
  const otp = Object.fromEntries(
    Array.from({ length: 10 }, (_, i) => [`+35900000099${i}`, `42499${i}`]),
  );

  it('draws ten distinct numbers and then fails clearly', async () => {
    const pool = createPhonePool(otp, 3, () => new Set());
    const drawn = new Set<string>();
    for (let i = 0; i < 10; i += 1) drawn.add((await pool.next()).phone);
    expect(drawn.size).toBe(10);
    await expect(pool.next()).rejects.toThrow(/pool is exhausted/);
  });

  it('skips numbers a query of auth.users shows in use, comparing digits only', async () => {
    const pool = createPhonePool(otp, 0, () => new Set(['359000000990', '359000000991']));
    const first = await pool.next();
    expect(first.phone).toBe('+359000000992');
    expect(first.code).toBe('424992');
  });

  it('fails when every number is in use', async () => {
    const used = new Set(Object.keys(otp).map((p) => p.slice(1)));
    await expect(createPhonePool(otp, 0, () => used).next()).rejects.toThrow(/exhausted/);
  });
});

describe('stack-prepare environment handling (acceptance 8)', () => {
  it('ignores a remote-looking SUPABASE_URL in the environment', async () => {
    const { loadStackEnv } = await lib();
    const before = process.env.SUPABASE_URL;
    process.env.SUPABASE_URL = 'https://remote.supabase.co';
    process.env.SUPABASE_SERVICE_ROLE_KEY = 'remote-secret';
    try {
      const env = loadStackEnv(9, { run: () => goodEnv });
      expect(env.SUPABASE_URL).toBe('http://127.0.0.1:63321');
      expect(env.SUPABASE_SERVICE_ROLE_KEY).toBe('sb_secret_local');
    } finally {
      if (before === undefined) delete process.env.SUPABASE_URL;
      else process.env.SUPABASE_URL = before;
      delete process.env.SUPABASE_SERVICE_ROLE_KEY;
    }
  });

  it('refuses a non-local host printed by db-slot.sh env with exit code 2', async () => {
    const { loadStackEnv } = await lib();
    const remote = goodEnv.replace('http://127.0.0.1:63321', 'https://abc.supabase.co');
    expect.assertions(2);
    try {
      loadStackEnv(9, { run: () => remote });
    } catch (error) {
      expect((error as Error).message).toMatch(/not local/);
      expect((error as { code: number }).code).toBe(2);
    }
  });

  it('accepts slots 1 to 11 only', async () => {
    const { parseSlot } = await lib();
    expect(parseSlot('11')).toBe(11);
    expect(() => parseSlot('0')).toThrow(/1 to 11/);
    expect(() => parseSlot('12')).toThrow(/1 to 11/);
    expect(() => parseSlot(undefined)).toThrow(/1 to 11/);
  });
});
