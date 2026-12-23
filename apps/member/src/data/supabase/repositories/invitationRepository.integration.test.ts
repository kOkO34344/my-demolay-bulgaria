/// <reference types="node" />
/**
 * M4a.11 integration test: invitations against the local full stack
 * (`npm run test:integration -- invitation`). The real adapter signs in as fixture personas, so SQL
 * decides who may invite, what the list shows (never a token) and what a stranger can learn from a
 * link. The real `invitation-email` function is called against the same stack with its negative cases.
 */
import { afterAll, describe, expect, it } from 'vitest';

import { ForbiddenError, NotFoundError } from '@/data/errors';
import type { Repositories } from '@/data/repositories';
import { idempotent } from '@/data/requestId';
import type { InvitationInput } from '@/domain';
import { e2eCredentials, personaTable, slotFrom, stackEnv } from '@/test/stack/env';

import { resetFunctionLimits } from '@/test/stack/limits';
import { sinkMessages } from '@/test/stack/sink';

import { createSupabaseClient, createSwitchableStorage } from '../client';
import { createSupabaseRepositories } from '../index';
import type { SupabaseDeps } from '../rpc';
import { createUrlSigner } from '../storage';

const CH1 = 'c0a00000-0000-4000-8000-000000000001';
const CH2 = 'c0a00000-0000-4000-8000-000000000002';

const open: SupabaseDeps[] = [];

function makeDeps(): SupabaseDeps {
  const env = stackEnv();
  const storage = createSwitchableStorage();
  const client = createSupabaseClient(
    { supabaseUrl: env.SUPABASE_URL, supabaseAnonKey: env.SUPABASE_ANON_KEY },
    { storage, autoRefreshToken: false },
  );
  const deps: SupabaseDeps = {
    client,
    env: { contractCheck: true, functionsEnabled: false },
    storage,
    signer: createUrlSigner(client),
  };
  open.push(deps);
  return deps;
}

interface Signed {
  repositories: Repositories;
  deps: SupabaseDeps;
}

async function signIn(key: string): Promise<Signed> {
  const record = personaTable()[key];
  if (!record) throw new Error(`unknown persona ${key}`);
  const deps = makeDeps();
  const repositories = createSupabaseRepositories(deps);
  await repositories.auth.login({
    username: record.email,
    password: e2eCredentials().password,
    remember: true,
  });
  await deps.client.rpc('onboarding_skip');
  return { repositories, deps };
}

/** A repository set with no session at all (the invitee). */
function anonymous(): Repositories {
  return createSupabaseRepositories(makeDeps());
}

afterAll(() => {
  for (const deps of open) deps.signer.dispose();
});

const run = Date.now().toString(36).toUpperCase();
let counter = 0;
function fresh(overrides: Partial<InvitationInput> = {}): InvitationInput {
  counter += 1;
  return {
    email: `inv-${run.toLowerCase()}-${counter}@example.org`,
    firstName: 'Boyan',
    lastName: `Test${counter}`,
    memberType: 'active',
    chapterId: CH1,
    demId: `DEM-INV-${run}-${counter}`,
    childDemId: null,
    ...overrides,
  };
}

describe('invitations against the stack', () => {
  it('an officer creates one: token and link only in the result, never in the list', async () => {
    const { repositories } = await signIn('u-officer');
    const input = fresh();
    const created = await idempotent(() => repositories.invitations.create(input));
    expect(created.token).toMatch(/^[0-9a-f]{32,}$/);
    expect(created.link).toBe(`/invite/${created.token}`);
    expect(created).toMatchObject({ email: input.email, status: 'pending', preApproved: false });
    expect(created.inviter.id).toBe(personaTable()['u-officer']?.id);
    expect(created.chapterName?.en).toEqual(expect.any(String));

    const listed = await repositories.invitations.list();
    const mine = listed.find((i) => i.id === created.id);
    expect(mine).toBeDefined();
    expect(mine).not.toHaveProperty('token');
    expect(mine).not.toHaveProperty('link');
  });

  it('a chapter officer cannot pre-approve; an administrator can', async () => {
    const officer = await signIn('u-officer');
    const admin = await signIn('u-admin');
    const byOfficer = await idempotent(() => officer.repositories.invitations.create(fresh()));
    const byAdmin = await idempotent(() => admin.repositories.invitations.create(fresh()));
    expect(byOfficer.preApproved).toBe(false);
    expect(byAdmin.preApproved).toBe(true);
  });

  it('refuses an officer inviting to another chapter, and a plain member entirely', async () => {
    const officer = await signIn('u-officer');
    await expect(
      idempotent(() => officer.repositories.invitations.create(fresh({ chapterId: CH2 }))),
    ).rejects.toBeInstanceOf(NotFoundError);
    const member = await signIn('u-member');
    await expect(member.repositories.invitations.list()).rejects.toBeInstanceOf(ForbiddenError);
  });

  it('refuses a second open invitation for the same email', async () => {
    const officer = await signIn('u-officer');
    const input = fresh();
    await idempotent(() => officer.repositories.invitations.create(input));
    await expect(
      idempotent(() => officer.repositories.invitations.create(input)),
    ).rejects.toMatchObject({ reasonKey: 'invitations.errors.alreadyInvited' });
  });

  it('previews anonymously with six server fields and nothing about the invitee (logic bug 8)', async () => {
    const officer = await signIn('u-officer');
    const input = fresh();
    const created = await idempotent(() => officer.repositories.invitations.create(input));
    const preview = await anonymous().invitations.preview(created.token ?? '');
    // The server sends the six fields; the adapter adds only the defaults of the later M2d fields.
    expect(Object.keys(preview).sort()).toEqual([
      'chapterName',
      'emailHint',
      'expiresAt',
      'firstName',
      'inviterName',
      'isMinor',
      'kind',
      'memberType',
      'needsBirthDate',
      'requiresParentEmail',
      'underParentConsentAge',
      'valid',
    ]);
    expect(preview.firstName).toBeNull();
    expect(preview.valid).toBe(true);
    expect(preview.emailHint).toMatch(/^.\*\*\*@example\.org$/);
    expect(JSON.stringify(preview)).not.toContain(input.firstName);
    expect(JSON.stringify(preview)).not.toContain(input.demId ?? 'never');
    await expect(anonymous().invitations.preview('0'.repeat(64))).rejects.toBeInstanceOf(
      NotFoundError,
    );
  });

  it('resend gives a new link and the old one stops working; revoke ends it', async () => {
    const officer = await signIn('u-officer');
    const created = await idempotent(() => officer.repositories.invitations.create(fresh()));
    const renewed = await idempotent(() => officer.repositories.invitations.resend(created.id));
    expect(renewed.token).toBeDefined();
    expect(renewed.token).not.toBe(created.token);
    await expect(anonymous().invitations.preview(created.token ?? '')).rejects.toBeInstanceOf(
      NotFoundError,
    );
    expect((await anonymous().invitations.preview(renewed.token ?? '')).valid).toBe(true);

    const revoked = await idempotent(() => officer.repositories.invitations.revoke(created.id));
    expect(revoked.status).toBe('revoked');
    expect(revoked).not.toHaveProperty('token');
    await expect(anonymous().invitations.preview(renewed.token ?? '')).rejects.toBeInstanceOf(
      NotFoundError,
    );
    await expect(
      idempotent(() => officer.repositories.invitations.resend(created.id)),
    ).rejects.toMatchObject({ reasonKey: 'invitations.errors.notPending' });
  });
});

describe('the invitation-email function', () => {
  /** The function's status for one call of the signed-in (or anonymous) repository set. */
  async function send(deps: SupabaseDeps, body: Record<string, unknown>): Promise<number> {
    resetFunctionLimits();
    const answer = await deps.client.functions.invoke('invitation-email', { body });
    const error = answer.error as { context: Response } | null;
    return error ? error.context.status : 200;
  }

  it('mails the invitation address with a link it builds itself', async () => {
    const officer = await signIn('u-officer');
    const input = fresh();
    const created = await idempotent(() => officer.repositories.invitations.create(input));
    expect(await send(officer.deps, { invitationId: created.id, token: created.token })).toBe(200);
    const [mail] = await sinkMessages({ to: input.email, limit: 1 });
    // The first of APP_ORIGINS, which is the app's preview address.
    expect(mail?.text).toContain(`http://localhost:${5000 + slotFrom()}/invite/${created.token}`);
  });

  it('refuses a token that does not match, a body with a link, and no caller', async () => {
    const officer = await signIn('u-officer');
    const input = fresh();
    const created = await idempotent(() => officer.repositories.invitations.create(input));
    const body = { invitationId: created.id, token: created.token };
    expect(await send(officer.deps, { ...body, token: 'f'.repeat(32) })).toBe(403);
    expect(await send(officer.deps, { ...body, link: 'https://evil.example/phish' })).toBe(422);
    expect(await send(makeDeps(), body)).toBe(401);
    expect(await sinkMessages({ to: input.email })).toEqual([]);
  });

  it('refuses a caller who cannot see the invitation (a plain member)', async () => {
    const officer = await signIn('u-officer');
    const input = fresh();
    const created = await idempotent(() => officer.repositories.invitations.create(input));
    const member = await signIn('u-member');
    expect(await send(member.deps, { invitationId: created.id, token: created.token })).toBe(403);
    expect(await sinkMessages({ to: input.email })).toEqual([]);
  });
});
