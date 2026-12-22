/// <reference types="node" />
/**
 * M4a.11 integration test: signup against the local full stack
 * (`npm run test:integration -- signup`). The real adapter runs in Node and calls the real `signup`
 * function; the codes are read from the message sink, so drafts, code hashes, GoTrue user creation,
 * finalize, the verification queue and sign-in are all real.
 */
import type { FunctionsHttpError } from '@supabase/supabase-js';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';

import {
  ApiUnavailableError,
  ConflictError,
  NotFoundError,
  UnauthorizedError,
  ValidationError,
} from '@/data/errors';
import type { Repositories } from '@/data/repositories';
import { idempotent } from '@/data/requestId';
import type { InvitationInput, SignupInput } from '@/domain';
import { e2eCredentials, personaTable, stackEnv } from '@/test/stack/env';

import { resetFunctionLimits } from '@/test/stack/limits';
import { codesFor, nextSmsPhone } from '@/test/stack/sink';

import { createSupabaseClient, createSwitchableStorage } from '../client';
import { createSupabaseRepositories } from '../index';
import type { SupabaseDeps } from '../rpc';
import { createUrlSigner } from '../storage';

const CH1 = 'c0a00000-0000-4000-8000-000000000001';
const PASSWORD = 'Strong!Pass2026';
const open: SupabaseDeps[] = [];

function makeDeps(functionsEnabled = true): SupabaseDeps {
  const env = stackEnv();
  const storage = createSwitchableStorage();
  const client = createSupabaseClient(
    { supabaseUrl: env.SUPABASE_URL, supabaseAnonKey: env.SUPABASE_ANON_KEY },
    { storage, autoRefreshToken: false },
  );
  const deps: SupabaseDeps = {
    client,
    env: { contractCheck: true, functionsEnabled },
    storage,
    signer: createUrlSigner(client),
  };
  open.push(deps);
  return deps;
}

/** The invitee or applicant: no session. */
function applicant(): Repositories {
  return createSupabaseRepositories(makeDeps());
}

async function signInAs(key: string): Promise<Repositories> {
  const record = personaTable()[key];
  if (!record) throw new Error(`unknown persona ${key}`);
  const deps = makeDeps(false);
  const repositories = createSupabaseRepositories(deps);
  await repositories.auth.login({
    username: record.email,
    password: e2eCredentials().password,
    remember: true,
  });
  await deps.client.rpc('onboarding_skip');
  return repositories;
}

afterAll(() => {
  for (const deps of open) deps.signer.dispose();
});

const run = Date.now().toString(36);
let counter = 0;
function signupInput(overrides: Partial<SignupInput> = {}): SignupInput {
  counter += 1;
  return {
    memberType: 'active',
    firstName: 'Kalin',
    lastName: `Signup${counter}`,
    email: `signup-${run}-${counter}@example.org`,
    phone: nextSmsPhone(),
    birthDate: `${new Date().getUTCFullYear() - 16}-03-20`,
    chapterId: CH1,
    demId: `DEM-SU-${run.toUpperCase()}-${counter}`,
    childDemId: null,
    password: PASSWORD,
    consents: { privacy: true, terms: true, photo: false },
    language: 'en',
    ...overrides,
  };
}

/** The two codes of a signup, from the mail and the SMS in the sink. */
async function codesOf(input: SignupInput) {
  return { emailCode: await codesFor(input.email), phoneCode: await codesFor(input.phone) };
}

async function startAndVerify(input: SignupInput) {
  const repo = applicant();
  const ticket = await repo.signup.start(input);
  const result = await repo.signup.verify({
    signupId: ticket.signupId,
    ...(await codesOf(input)),
  });
  return { ticket, result, repo };
}

// One machine reaches the per-address signup and SMS limits within this file.
beforeEach(resetFunctionLimits);

describe('signup against the stack', () => {
  it('lists the active chapters and the current consent versions anonymously', async () => {
    const options = await applicant().signup.options();
    expect(options.chapters.length).toBeGreaterThan(0);
    expect(options.consentVersions.privacy).toMatch(/\d/);
  });

  it('refuses a signed consent version that is no longer current (consentRequired)', async () => {
    const options = await applicant().signup.options();
    const { language, ...input } = signupInput();
    const stale = { ...options.consentVersions, privacy: 'v0-stale' };
    const answer = await makeDeps().client.functions.invoke('signup', {
      body: {
        action: 'start',
        input: {
          ...input,
          ...(language ? { language } : {}),
          childDemId: null,
          invitationToken: null,
          consentVersions: stale,
        },
      },
    });
    const response = (answer.error as FunctionsHttpError).context as Response;
    expect(response.status).toBe(422);
    expect(await response.json()).toMatchObject({
      error: { key: 'signup.errors.consentRequired', field: 'consents.privacy' },
    });
  });

  it('is "not connected yet" when the functions are switched off', async () => {
    const repositories = createSupabaseRepositories(makeDeps(false));
    await expect(repositories.signup.start(signupInput())).rejects.toBeInstanceOf(
      ApiUnavailableError,
    );
  });

  it('starts, confirms both codes, waits in the queue, is approved and signs in with the typed password (language en)', async () => {
    const input = signupInput();
    const { ticket, result } = await startAndVerify(input);
    expect(ticket.delivery).toBe('email_sms');
    expect(ticket).not.toHaveProperty('simulatedEmailCode');
    expect(result).toEqual({ status: 'pending_verification' });

    // Before approval the hook refuses the sign-in.
    const member = createSupabaseRepositories(makeDeps(false));
    await expect(
      member.auth.login({ username: input.email, password: PASSWORD, remember: false }),
    ).rejects.toMatchObject({ reason: 'account_pending' });

    const admin = await signInAs('u-admin');
    const queue = await admin.verifications.list();
    const mine = queue.find((row) => row.email === input.email);
    expect(mine).toBeDefined();
    expect(mine).toMatchObject({ memberType: 'active', claimedDemId: input.demId?.toUpperCase() });
    await idempotent(() =>
      admin.verifications.decide({ userId: mine!.userId, decision: 'approve', reason: '' }),
    );

    // The exact password typed at start signs in (the bcrypt hash path), a wrong one does not.
    const session = await member.auth.login({
      username: input.email,
      password: PASSWORD,
      remember: false,
    });
    expect(session.member.language).toBe('en');
    const other = createSupabaseRepositories(makeDeps(false));
    await expect(
      other.auth.login({ username: input.email, password: `${PASSWORD}x`, remember: false }),
    ).rejects.toBeInstanceOf(UnauthorizedError);

    // Onboarding: a new member answers or skips.
    expect((await member.onboarding.mine()).state).toBe('not_started');
    const skipped = await member.onboarding.skip();
    expect(skipped.state).toBe('skipped');
  });

  it('reports a wrong code per field and the fifth wrong attempt deletes the draft', async () => {
    const repo = applicant();
    const input = signupInput();
    const ticket = await repo.signup.start(input);
    const codes = await codesOf(input);
    const wrong = codes.phoneCode === '000000' ? '111111' : '000000';

    const first = await repo.signup
      .verify({ signupId: ticket.signupId, emailCode: codes.emailCode, phoneCode: wrong })
      .catch((e: unknown) => e);
    expect(first).toBeInstanceOf(ValidationError);
    expect((first as ValidationError).fieldErrors).toEqual({
      phoneCode: 'signup.errors.wrongCode',
    });

    let last: unknown;
    for (let attempt = 2; attempt <= 5; attempt += 1) {
      last = await repo.signup
        .verify({ signupId: ticket.signupId, emailCode: codes.emailCode, phoneCode: wrong })
        .catch((e: unknown) => e);
    }
    expect((last as ValidationError).formErrorKey).toBe('signup.errors.tooManyAttempts');
    // The draft is gone: even the right codes are refused now.
    await expect(
      repo.signup.verify({ signupId: ticket.signupId, ...codes }),
    ).rejects.toBeInstanceOf(NotFoundError);
  });

  it('allows a resend only after the cooldown (conflict, rateLimited)', async () => {
    const repo = applicant();
    const ticket = await repo.signup.start(signupInput());
    const refused = await repo.signup.resend(ticket.signupId).catch((e: unknown) => e);
    expect(refused).toBeInstanceOf(ConflictError);
    expect(refused).toMatchObject({ reasonKey: 'accounts.errors.rateLimited' });
  });

  it('a parent whose child DeM ID is unknown waits and cannot be approved (childNotFound)', async () => {
    const input = signupInput({
      memberType: 'parent',
      demId: null,
      childDemId: `DEM-NOBODY-${run.toUpperCase()}`,
      birthDate: '1980-05-05',
    });
    const { result } = await startAndVerify(input);
    expect(result.status).toBe('pending_verification');
    const admin = await signInAs('u-admin');
    const row = (await admin.verifications.list()).find((r) => r.email === input.email);
    expect(row?.checks.child).toEqual({ found: false, inVerifierScope: false });
    await expect(
      idempotent(() =>
        admin.verifications.decide({ userId: row!.userId, decision: 'approve', reason: '' }),
      ),
    ).rejects.toMatchObject({ reasonKey: 'signup.errors.childNotFound' });
    // Clean up: reject, which erases the applicant.
    await idempotent(() =>
      admin.verifications.decide({
        userId: row!.userId,
        decision: 'reject',
        reason: 'Integration test cleanup',
      }),
    );
  });

  it('rejecting erases the applicant: nothing is left to sign in with', async () => {
    const input = signupInput();
    await startAndVerify(input);
    const admin = await signInAs('u-admin');
    const row = (await admin.verifications.list()).find((r) => r.email === input.email);
    await idempotent(() =>
      admin.verifications.decide({
        userId: row!.userId,
        decision: 'reject',
        reason: 'Not on the member list',
      }),
    );
    expect((await admin.verifications.list()).some((r) => r.email === input.email)).toBe(false);
    const member = createSupabaseRepositories(makeDeps(false));
    await expect(
      member.auth.login({ username: input.email, password: PASSWORD, remember: false }),
    ).rejects.toBeDefined();
  });

  it('an invitation decides email, type, chapter and DeM ID; typed foreign values change nothing (logic bug 1)', async () => {
    const admin = await signInAs('u-admin');
    counter += 1;
    const invited: InvitationInput = {
      email: `invited-${run}-${counter}@example.org`,
      firstName: 'Ivo',
      lastName: 'Invited',
      memberType: 'active',
      chapterId: CH1,
      demId: `DEM-IV-${run.toUpperCase()}-${counter}`,
      childDemId: null,
    };
    const invitation = await idempotent(() => admin.invitations.create(invited));
    expect(invitation.preApproved).toBe(true);

    const typed = signupInput({
      email: `someone-else-${run}-${counter}@example.org`,
      memberType: 'parent',
      chapterId: 'c0a00000-0000-4000-8000-000000000002',
      demId: 'DEM-FOREIGN-1',
      childDemId: 'DEM-FOREIGN-2',
      invitationToken: invitation.token ?? '',
      birthDate: `${new Date().getUTCFullYear() - 16}-03-20`,
    });
    const repo = applicant();
    const ticket = await repo.signup.start({ ...typed, memberType: 'active' });
    const result = await repo.signup.verify({
      signupId: ticket.signupId,
      ...(await codesOf({ ...typed, email: invited.email })),
    });
    // A pre-approved invitation opens the account at once.
    expect(result.status).toBe('active');

    const member = createSupabaseRepositories(makeDeps(false));
    const session = await member.auth.login({
      username: invited.email,
      password: PASSWORD,
      remember: false,
    });
    expect(session.member.memberType).toBe('active');
    expect(session.member.demId).toBe(invited.demId?.toUpperCase());
    expect(session.member.chapterId).toBe(CH1);
    // The foreign address never became an account.
    const stranger = createSupabaseRepositories(makeDeps(false));
    await expect(
      stranger.auth.login({ username: typed.email, password: PASSWORD, remember: false }),
    ).rejects.toBeDefined();
  });
});
