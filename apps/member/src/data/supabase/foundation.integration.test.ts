/// <reference types="node" />
/**
 * M4a.3 integration test: the real adapter in Node against the local full stack
 * (`npm run test:integration -- src/data/supabase`, needs `scripts/db-slot.sh up`, `reset` and
 * `npm run stack:prepare`). Signs in as the fixture personas of supabase/fixtures/personas.json.
 */
import { afterAll, describe, expect, it } from 'vitest';

import { buildSubject } from '@/auth/subject';
import { ForbiddenError, NotFoundError, UnauthorizedError } from '@/data/errors';
import { newRequestId, withRequestId } from '@/data/requestId';
import type { Repositories } from '@/data/repositories';
import { e2eCredentials, personaTable, stackEnv } from '@/test/stack/env';

import { createSupabaseClient, createSwitchableStorage } from './client';
import { AUTH_STORAGE_KEY } from './constants';
import { createSupabaseRepositories } from './index';
import { callRpc, type SupabaseDeps } from './rpc';
import { createUrlSigner } from './storage';

function makeDeps(): SupabaseDeps {
  const env = stackEnv();
  const storage = createSwitchableStorage();
  const client = createSupabaseClient(
    { supabaseUrl: env.SUPABASE_URL, supabaseAnonKey: env.SUPABASE_ANON_KEY },
    { storage, autoRefreshToken: false },
  );
  return {
    client,
    env: { contractCheck: true, functionsEnabled: false },
    storage,
    signer: createUrlSigner(client),
  };
}

// Not wrapped in `withTypedErrors`: importing the registry builds the app's own repositories at load.
interface Signed {
  deps: SupabaseDeps;
  repositories: Repositories;
}

const open: SupabaseDeps[] = [];
function setup(): Signed {
  const deps = makeDeps();
  open.push(deps);
  return { deps, repositories: createSupabaseRepositories(deps) };
}

async function signIn(key: string) {
  const record = personaTable()[key];
  if (!record) throw new Error(`unknown persona ${key}`);
  const { deps, repositories } = setup();
  const session = await repositories.auth.login({
    username: record.email,
    password: e2eCredentials().password,
    remember: true,
  });
  return { deps, repositories, session, id: record.id };
}

afterAll(() => {
  for (const deps of open) deps.signer.dispose();
});

const byRole = <T extends { role: string }>(items: T[]) =>
  [...items].sort((a, b) => a.role.localeCompare(b.role));

describe('the session of a fixture persona', () => {
  it('u-member: the subject equals my_subject and buildSubject of the same facts, with no roles', async () => {
    const { deps, session, id } = await signIn('u-member');
    expect(session.user.id).toBe(id);
    expect(session.member.userId).toBe(id);
    expect(session.assignments).toEqual([]);
    expect(session.subject.roles).toEqual([]);
    expect(session.demo).toEqual({ enabled: false, override: null });
    expect(session.user.mfaEnabled).toBe(false);

    const direct = await callRpc<typeof session.subject>(deps, 'my_subject');
    expect(session.subject).toMatchObject({
      userId: direct.userId,
      memberType: direct.memberType,
      accountStatus: direct.accountStatus,
      homeChapterId: direct.homeChapterId,
      linkedMemberIds: direct.linkedMemberIds,
    });
    const built = buildSubject({
      userId: session.subject.userId,
      memberType: session.subject.memberType,
      accountStatus: session.subject.accountStatus,
      homeChapterId: session.subject.homeChapterId,
      linkedMemberIds: session.subject.linkedMemberIds,
      assignments: session.assignments,
      specialAssignments: session.specialAssignments,
      demoModeEnabled: false,
    });
    expect(byRole(built.roles)).toEqual(byRole(session.subject.roles));
    expect(built.memberType).toBe(session.subject.memberType);
  });

  it('u-member: the session survives a reload through getSession and is gone after logout', async () => {
    const { deps, repositories, id } = await signIn('u-member');
    const again = await repositories.auth.getSession();
    expect(again?.user.id).toBe(id);
    expect(deps.storage.getItem(AUTH_STORAGE_KEY)).not.toBeNull();
    await repositories.auth.logout();
    expect(deps.storage.getItem(AUTH_STORAGE_KEY)).toBeNull();
    expect(await repositories.auth.getSession()).toBeNull();
  });

  it('u-officer: the Chapter Secretary role row has an id and the chapter scope', async () => {
    const { session } = await signIn('u-officer');
    const row = session.assignments.find((a) => a.role === 'ch_sec');
    expect(row?.id).toMatch(/^[0-9a-f-]{36}$/);
    expect(row?.scope.level).toBe('chapter');
    expect(row?.scope.chapterIds).toHaveLength(1);
    expect(row?.endedAt).toBeNull();
    expect(session.subject.roles.map((r) => r.role)).toContain('ch_sec');
  });

  it('u-admin: two role rows', async () => {
    const { session } = await signIn('u-admin');
    expect(session.assignments).toHaveLength(2);
    expect(session.subject.roles).toHaveLength(2);
  });

  it('u-parent: linkedMemberIds holds u-member, and the linked child is named', async () => {
    const { session } = await signIn('u-parent');
    const child = personaTable()['u-member']!.id;
    expect(session.subject.linkedMemberIds).toContain(child);
    expect(session.member.linkedMembers.map((c) => c.id)).toContain(child);
    expect(session.subject.memberType).toBe('parent');
  });
});

describe('sign-in refusals', () => {
  it.each([
    ['x-locked-pending', 'account_pending'],
    ['x-locked-suspended', 'account_suspended'],
    ['x-locked-expelled', 'account_expelled'],
  ])('%s is refused with %s and no session is stored', async (key, reason) => {
    const { deps, repositories } = setup();
    const error = await repositories.auth
      .login({
        username: personaTable()[key]!.email,
        password: e2eCredentials().password,
        remember: true,
      })
      .catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ForbiddenError);
    expect((error as ForbiddenError).reason).toBe(reason);
    expect(deps.storage.getItem(AUTH_STORAGE_KEY)).toBeNull();
    const { data } = await deps.client.auth.getSession();
    expect(data.session).toBeNull();
  });

  it('a wrong password is invalid_credentials, with no hint whether the account exists', async () => {
    const { repositories } = setup();
    const known = await repositories.auth
      .login({
        username: personaTable()['u-member']!.email,
        password: 'definitely-wrong',
        remember: true,
      })
      .catch((e: unknown) => e);
    const unknown = await repositories.auth
      .login({ username: 'nobody-here@example.org', password: 'definitely-wrong', remember: true })
      .catch((e: unknown) => e);
    expect(known).toBeInstanceOf(UnauthorizedError);
    expect((known as UnauthorizedError).reason).toBe('invalid_credentials');
    expect(unknown).toBeInstanceOf(UnauthorizedError);
    expect((unknown as UnauthorizedError).messageKey).toBe((known as UnauthorizedError).messageKey);
  });

  it('a member suspended after sign-in gets account_inactive from the next RPC', async () => {
    // A member with no role and no other use on the stack: a suspension ends the member's roles, and reinstating does not
    // give them back, so a role holder (the Treasurer of the dues tests) would come back without them.
    const member = await signIn('u-s09');
    const admin = await signIn('u-admin');
    const status = (to: 'suspended' | 'active') =>
      callRpc(
        admin.deps,
        'set_member_status',
        { p_user_id: member.id, p_to: to, p_reason: 'M4a.3 integration test' },
        { audited: true },
      );
    // The request id is not read from a wrapper here: each call is its own action.
    await withRequestId(newRequestId(), () => status('suspended'));
    try {
      const error = await member.repositories.onboarding.mine().catch((e: unknown) => e);
      expect(error).toBeInstanceOf(ForbiddenError);
      expect((error as ForbiddenError).reason).toBe('account_inactive');
      const write = await member.repositories.notifications.markAllRead().catch((e: unknown) => e);
      expect(write).toBeInstanceOf(ForbiddenError);
    } finally {
      await withRequestId(newRequestId(), () => status('active'));
    }
    expect((await member.repositories.members.getMe()).userId).toBe(member.id);
  });
});

describe('the shell reads', () => {
  it('chapters, notifications and onboarding answer for u-member', async () => {
    const { repositories, session } = await signIn('u-member');
    const chapters = await repositories.chapters.list();
    expect(chapters.length).toBeGreaterThanOrEqual(3);
    const home = chapters.find((c) => c.id === session.member.chapterId);
    expect(home).toBeDefined();
    const detail = await repositories.chapters.get(session.member.chapterId);
    expect(detail.id).toBe(home?.id);
    expect(detail.memberCount).toBeGreaterThan(0);
    await expect(
      repositories.chapters.get('c0a00000-0000-4000-8000-0000000000ff'),
    ).rejects.toBeInstanceOf(NotFoundError);

    const count = await repositories.notifications.unreadCount();
    expect(Number.isInteger(count)).toBe(true);
    const all = await repositories.notifications.list({ filter: 'all', limit: 10 });
    expect(Array.isArray(all)).toBe(true);
    await repositories.notifications.markAllRead();
    expect(await repositories.notifications.unreadCount()).toBe(0);

    const onboarding = await repositories.onboarding.mine();
    expect(['not_started', 'skipped', 'completed']).toContain(onboarding.state);
    expect(Array.isArray(onboarding.answers.interests)).toBe(true);
  });

  it("notification_mark_read of somebody else's or an unknown id is NotFound", async () => {
    const { repositories } = await signIn('u-member');
    await expect(
      repositories.notifications.markRead('00000000-0000-4000-8000-0000000000aa'),
    ).rejects.toBeInstanceOf(NotFoundError);
  });
});

describe('storage', () => {
  it('a path nobody can sign is null, never an exception', async () => {
    const { deps } = await signIn('u-member');
    const urls = await deps.signer.signMany('avatars', ['does-not-exist/nothing.png']);
    expect(urls.get('does-not-exist/nothing.png')).toBeNull();
  });
});
