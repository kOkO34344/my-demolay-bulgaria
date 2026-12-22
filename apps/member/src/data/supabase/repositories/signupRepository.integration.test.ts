/// <reference types="node" />
/**
 * M4a.11 integration test: signup against the local full stack
 * (`npm run test:integration -- signup`). The real adapter runs in Node; the `signup` function is
 * the test-side fake of `e2e-db/support/fakes/signup.ts` (same HMAC code as the browser spec), so
 * the SQL half is real: drafts, code hashes, the bcrypt password hash, GoTrue user creation,
 * finalize, the verification queue and sign-in.
 */
import { FunctionsHttpError } from '@supabase/supabase-js';
import { afterAll, describe, expect, it } from 'vitest';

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

import {
  createSignupFake,
  freshSignupPhone,
  type SignupFake,
} from '../../../../e2e-db/support/fakes/signup';
import { createSupabaseClient, createSwitchableStorage } from '../client';
import { createSupabaseRepositories } from '../index';
import type { SupabaseDeps } from '../rpc';
import { createUrlSigner } from '../storage';

const CH1 = 'c0a00000-0000-4000-8000-000000000001';
const PASSWORD = 'Strong!Pass2026';
const open: SupabaseDeps[] = [];

/** Sends `client.functions.invoke(name)` to the fake the way supabase-js reports a function answer. */
function routeFunctions(deps: SupabaseDeps, fake: SignupFake): void {
  const functions = {
    invoke: async (name: string, init: { body: unknown }) => {
      if (name !== 'signup') {
        return { data: null, error: new FunctionsHttpError(new Response('{}', { status: 404 })) };
      }
      const answer = await fake.handle(init.body);
      if ((answer.status ?? 200) >= 400) {
        return {
          data: null,
          error: new FunctionsHttpError(
            new Response(JSON.stringify(answer.body), { status: answer.status }),
          ),
        };
      }
      return { data: answer.body, error: null };
    },
  };
  Object.defineProperty(deps.client, 'functions', { value: functions });
}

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

/** The invitee or applicant: no session, the function is the fake. */
function applicant(fake: SignupFake): Repositories {
  const deps = makeDeps();
  routeFunctions(deps, fake);
  return createSupabaseRepositories(deps);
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
    phone: freshSignupPhone(),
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

async function startAndVerify(fake: SignupFake, input: SignupInput) {
  const repo = applicant(fake);
  const ticket = await repo.signup.start(input);
  const codes = fake.codesFor(ticket.signupId);
  const result = await repo.signup.verify({ signupId: ticket.signupId, ...codes });
  return { ticket, result, repo };
}

describe('signup against the stack', () => {
  it('lists the active chapters and the current consent versions anonymously', async () => {
    const options = await applicant(createSignupFake()).signup.options();
    expect(options.chapters.length).toBeGreaterThan(0);
    expect(options.consentVersions.privacy).toMatch(/\d/);
  });

  it('refuses a signed consent version that is no longer current (consentRequired)', async () => {
    const fake = createSignupFake();
    const options = await applicant(fake).signup.options();
    const { language, ...input } = signupInput();
    const stale = { ...options.consentVersions, privacy: 'v0-stale' };
    const answer = await fake.handle({
      action: 'start',
      input: { ...input, ...(language ? { language } : {}), consentVersions: stale },
    });
    expect(answer.status).toBe(422);
    expect(answer.body).toMatchObject({
      error: { key: 'signup.errors.consentRequired', field: 'consents.privacy' },
    });
  });

  it('is "not connected yet" when the functions are switched off', async () => {
    // The local stack runs the real function; M4b's own integration tests cover it.
    const repositories = createSupabaseRepositories(makeDeps(false));
    await expect(repositories.signup.start(signupInput())).rejects.toBeInstanceOf(
      ApiUnavailableError,
    );
  });

  it('starts, confirms both codes, waits in the queue, is approved and signs in with the typed password (language en)', async () => {
    const fake = createSignupFake();
    const input = signupInput();
    const { ticket, result } = await startAndVerify(fake, input);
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
    const fake = createSignupFake();
    const repo = applicant(fake);
    const ticket = await repo.signup.start(signupInput());
    const codes = fake.codesFor(ticket.signupId);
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
    const fake = createSignupFake();
    const repo = applicant(fake);
    const ticket = await repo.signup.start(signupInput());
    const refused = await repo.signup.resend(ticket.signupId).catch((e: unknown) => e);
    expect(refused).toBeInstanceOf(ConflictError);
    expect(refused).toMatchObject({ reasonKey: 'accounts.errors.rateLimited' });
  });

  it('a parent whose child DeM ID is unknown waits and cannot be approved (childNotFound)', async () => {
    const fake = createSignupFake();
    const input = signupInput({
      memberType: 'parent',
      demId: null,
      childDemId: `DEM-NOBODY-${run.toUpperCase()}`,
      birthDate: '1980-05-05',
    });
    const { result } = await startAndVerify(fake, input);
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
    const fake = createSignupFake();
    const input = signupInput();
    await startAndVerify(fake, input);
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
    const fake = createSignupFake();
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
    const { result } = await startAndVerify(fake, { ...typed, memberType: 'active' });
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
