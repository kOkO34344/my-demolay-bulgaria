/**
 * `signup` on a running full stack: the codes reach the sink, a wrong code costs an attempt, the
 * account exists only after both codes, and an address that is taken looks like a new one.
 */
import { beforeAll, describe, expect, it } from 'vitest';

import {
  applicant,
  authApi,
  codeOf,
  fn,
  newestId,
  PASSWORD,
  persona,
  query,
  resetLimits,
  running,
  serviceKey,
  signIn,
  signupInput,
  sink,
  type Applicant,
} from '../../tools/functions-stack';

const signup = (body: unknown) => fn('signup', { body });

async function codesFor(person: Applicant, email: string = person.email) {
  return {
    emailCode: codeOf((await sink(email))[0]),
    phoneCode: codeOf((await sink(person.phone))[0]),
  };
}

async function start(person: Applicant, overrides: Record<string, unknown> = {}) {
  await resetLimits();
  const answer = await signup({ action: 'start', input: await signupInput(person, overrides) });
  expect(answer.status).toBe(200);
  expect(Object.keys(answer.body).sort()).toEqual(['expiresAt', 'phoneCode', 'signupId']);
  // The full stack runs with the phone switch on, so a code is texted.
  expect(answer.body.phoneCode).toBe(true);
  return answer.body.signupId as string;
}

describe.skipIf(!running)('signup on a full stack', () => {
  beforeAll(resetLimits);

  it('sends both codes, refuses a wrong one and makes the account from the right ones', async () => {
    const person = applicant('Signup');
    const signupId = await start(person, { language: 'bg' });
    const mail = (await sink(person.email))[0];
    expect(mail?.text).toContain('код');
    const codes = await codesFor(person);
    const wrong = codes.phoneCode === '000000' ? '111111' : '000000';

    const refused = await signup({ action: 'verify', signupId, ...codes, phoneCode: wrong });
    expect(refused.status).toBe(200);
    expect(refused.body).toMatchObject({ verified: false, field: 'phoneCode', attemptsLeft: 4 });

    const verified = await signup({ action: 'verify', signupId, ...codes });
    expect(verified.body).toEqual({ verified: true, status: 'pending_verification' });
    // The hook refuses the sign-in until a verifier approves.
    expect((await signIn(person.email, PASSWORD)).body.msg).toBe('account_pending');
    const user = await authApi<{ app_metadata: { created_by?: string }; phone: string }>(
      `admin/users/${signupId}`,
      { apikey: serviceKey },
    );
    expect(user.body.app_metadata.created_by).toBe('signup');
    expect(user.body.phone).toBe(person.phone.slice(1));
  });

  it('refuses a resend within the cooldown', async () => {
    const signupId = await start(applicant('Cooldown'));
    const answer = await signup({ action: 'resend', signupId });
    expect(answer.status).toBe(409);
    expect(answer.body).toMatchObject({ error: { key: 'accounts.errors.rateLimited' } });
  });

  it('answers a taken address like a new one and writes nothing', async () => {
    const person = { ...applicant('Taken'), email: persona('u-member').email };
    const before = await newestId(person.email);
    const signupId = await start(person);
    expect(await newestId(person.email)).toBeGreaterThan(before);
    const verified = await signup({ action: 'verify', signupId, ...(await codesFor(person)) });
    expect(verified.body).toEqual({ verified: true, status: 'pending_verification' });
    const rows = await query('select 1 from public.members where user_id = $1', [signupId]);
    expect(rows).toEqual([]);
  });

  it('refuses a body with an unknown key and an unsigned consent version', async () => {
    const input = await signupInput(applicant('Strict'));
    await resetLimits();
    const extra = await signup({ action: 'start', input: { ...input, role: 'admin' } });
    expect(extra.status).toBe(422);
    const stale = await signup({
      action: 'start',
      input: { ...input, consentVersions: { privacy: 'v0', terms: 'v0', photo: 'v0' } },
    });
    expect(stale.body).toMatchObject({ error: { key: 'signup.errors.consentRequired' } });
  });
});
