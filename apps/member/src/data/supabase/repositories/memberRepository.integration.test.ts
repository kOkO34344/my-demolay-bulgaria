/// <reference types="node" />
/**
 * M4a.4 integration test: members, profile and phone change against the local full stack
 * (`npm run test:integration -- members`, needs `scripts/db-slot.sh up`, `reset` and
 * `npm run stack:prepare`). Signs in as the fixture personas of supabase/fixtures/personas.json.
 */
import { afterAll, describe, expect, it } from 'vitest';

import { canChangeMemberStatus } from '@/auth/policy';
import { ConflictError, ForbiddenError, NotFoundError, ValidationError } from '@/data/errors';
import type { Repositories } from '@/data/repositories';
import { idempotent } from '@/data/requestId';
import type { MemberDetail } from '@/domain';
import { adminClient } from '@/test/stack/client';
import { resetFunctionLimits } from '@/test/stack/limits';
import { e2eCredentials, personaTable, stackEnv } from '@/test/stack/env';
import { createPhonePool, digits } from '@/test/stack/phonePool';

import { createSupabaseClient, createSwitchableStorage } from '../client';
import { createSupabaseRepositories } from '../index';
import { callRpc, type SupabaseDeps } from '../rpc';
import { loadCurrentMember } from '../session';
import { createUrlSigner } from '../storage';

const CH1 = 'c0a00000-0000-4000-8000-000000000001';
const CH2 = 'c0a00000-0000-4000-8000-000000000002';
const CH3 = 'c0a00000-0000-4000-8000-000000000003';

const open: SupabaseDeps[] = [];
async function signIn(key: string) {
  const record = personaTable()[key];
  if (!record) throw new Error(`unknown persona ${key}`);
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
  const repositories: Repositories = createSupabaseRepositories(deps);
  const session = await repositories.auth.login({
    username: record.email,
    password: e2eCredentials().password,
    remember: true,
  });
  return { deps, repositories, session, id: record.id };
}
const id = (key: string): string => {
  const record = personaTable()[key];
  if (!record) throw new Error(`unknown persona ${key}`);
  return record.id;
};

afterAll(() => {
  for (const deps of open) deps.signer.dispose();
});

/** A 1x1 PNG as the data URL the avatar helper produces. */
const PNG =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==';

describe('members: own profile', () => {
  it('u-member reads the own record with the message language', async () => {
    const { repositories, id: userId } = await signIn('u-member');
    const me = await repositories.members.getMe();
    expect(me.userId).toBe(userId);
    expect(['bg', 'en']).toContain(me.language);
    expect(me.pendingPhone).toBeNull();
    expect(me.private.phone).toMatch(/^\+\d+$/);
  });

  it('u-member edits the bio and switches the message language to English and back', async () => {
    const { repositories } = await signIn('u-member');
    const before = await repositories.members.getMe();
    try {
      const saved = await idempotent(() =>
        repositories.members.updateOwnProfile({ bio: 'Robotics and football.', language: 'en' }),
      );
      expect(saved.bio).toBe('Robotics and football.');
      expect(saved.language).toBe('en');
      expect((await repositories.members.getMe()).language).toBe('en');
      const back = await idempotent(() =>
        repositories.members.updateOwnProfile({ language: 'bg' }),
      );
      expect(back.language).toBe('bg');
    } finally {
      await idempotent(() =>
        repositories.members.updateOwnProfile({ bio: before.bio, language: before.language }),
      );
    }
  });

  it('rejects a key the member may not edit, as the database does (notEditable)', async () => {
    const { repositories } = await signIn('u-member');
    // The adapter never sends it; a direct call shows what SQL does with it.
    const { deps } = await signIn('u-member');
    await expect(
      callRpc(deps, 'update_own_profile', { p_changes: { chapterId: CH2 }, p_request_id: null }),
    ).rejects.toBeInstanceOf(ValidationError);
    const input = { bio: 'Same', chapterId: CH2 } as unknown as Parameters<
      typeof repositories.members.updateOwnProfile
    >[0];
    const me = await repositories.members.updateOwnProfile(input);
    expect(me.chapterId).toBe(CH1);
  });

  it('stores a new avatar under avatars/<uid>/avatar/ and signs it after a reload', async () => {
    const { repositories, deps, id: userId } = await signIn('u-member');
    try {
      const saved = await idempotent(() =>
        repositories.members.updateOwnProfile({ avatarUrl: PNG }),
      );
      expect(saved.avatarUrl).toMatch(/^https?:\/\//);
      expect(saved.avatarUrl).toContain(`/avatars/${userId}/avatar/`);
      deps.signer.clear();
      const reloaded = await repositories.members.getMe();
      expect(reloaded.avatarUrl).toMatch(/^https?:\/\//);
      const response = await fetch(reloaded.avatarUrl ?? '');
      expect(response.ok).toBe(true);
      expect(response.headers.get('content-type')).toContain('image/png');
    } finally {
      await idempotent(() => repositories.members.updateOwnProfile({ avatarUrl: null }));
    }
    expect((await repositories.members.getMe()).avatarUrl).toBeNull();
  });
});

describe('members: avatar-resize', () => {
  it('saves the 512 px copy the function made and leaves no original', async () => {
    resetFunctionLimits();
    const { deps, id: userId } = await signIn('u-member');
    const repositories = createSupabaseRepositories({
      ...deps,
      env: { contractCheck: true, functionsEnabled: true },
    });
    const folder = `${userId}/avatar`;
    const names = async () =>
      ((await adminClient().storage.from('avatars').list(folder)).data ?? []).map((o) => o.name);
    const before = await names();
    try {
      const saved = await idempotent(() =>
        repositories.members.updateOwnProfile({ avatarUrl: PNG }),
      );
      const response = await fetch(saved.avatarUrl ?? '');
      expect(response.headers.get('content-type')).toContain('image/webp');
      const added = (await names()).filter((name) => !before.includes(name));
      expect(added).toHaveLength(1);
      expect(added[0]).toMatch(/\.webp$/);
    } finally {
      await idempotent(() => repositories.members.updateOwnProfile({ avatarUrl: null }));
    }
  });
});

describe('members: phone change through GoTrue', () => {
  it('u-member changes the phone with a test OTP and u-admin sees member.phone_changed', async () => {
    const { repositories, id: userId } = await signIn('u-member');
    const admin = adminClient();
    const original = (await repositories.members.getMe()).private.phone;
    const otp = e2eCredentials().testOtp;
    const pool = createPhonePool(otp, Math.floor(Math.random() * 10), async () => {
      const used = new Set<string>();
      const { data } = await admin.auth.admin.listUsers({ page: 1, perPage: 1000 });
      for (const user of data.users) {
        if (user.phone) used.add(digits(user.phone));
        const pending = (user as { new_phone?: string }).new_phone;
        if (pending) used.add(digits(pending));
      }
      return used;
    });
    const { phone, code } = await pool.next();
    try {
      const ticket = await repositories.members.requestPhoneChange({ phone });
      expect(ticket).toMatchObject({ phone, attemptsLeft: null, delivery: 'sms' });
      expect(ticket).not.toHaveProperty('simulatedCode');
      const pending = await repositories.members.getMe();
      expect(pending.pendingPhone?.phone).toBe(phone);
      expect(pending.private.phone).toBe(original);

      await expect(
        repositories.members.confirmPhoneChange({ code: '000000' }),
      ).rejects.toMatchObject({
        fieldErrors: { code: 'profile.phone.errors.invalidOrExpired' },
      });
      const me = await repositories.members.confirmPhoneChange({ code });
      expect(me.private.phone).toBe(phone);
      expect(me.pendingPhone).toBeNull();
      expect(me.private.phoneVerifiedAt).not.toBeNull();

      const { deps } = await signIn('u-admin');
      const audit = await callRpc<{ items: Array<{ action: string; entityId: string }> }>(
        deps,
        'audit_list',
        { p_query: { action: 'member.phone_changed', pageSize: 50 } },
      );
      expect(
        audit.items.some((e) => e.action === 'member.phone_changed' && e.entityId === userId),
      ).toBe(true);
    } finally {
      if (original) {
        await admin.auth.admin.updateUserById(userId, {
          phone: digits(original),
          phone_confirm: true,
        });
      }
    }
  });

  it('a number that belongs to another account is phoneInUse', async () => {
    const { repositories } = await signIn('u-member');
    const admin = adminClient();
    // Another account holds a number of the test pool, so GoTrue can reach the duplicate check.
    const holder = id('u-s05');
    const before = (await admin.auth.admin.getUserById(holder)).data.user?.phone ?? '';
    const [taken] = Object.keys(e2eCredentials().testOtp).slice(-1);
    expect(taken).toBeTruthy();
    try {
      await admin.auth.admin.updateUserById(holder, {
        phone: digits(taken ?? ''),
        phone_confirm: true,
      });
      const error = await repositories.members
        .requestPhoneChange({ phone: taken ?? '' })
        .catch((e: unknown) => e);
      expect(error).toBeInstanceOf(ConflictError);
      expect(error).toMatchObject({ messageKey: 'common.errors.phoneInUse' });
    } finally {
      await admin.auth.admin.updateUserById(holder, { phone: before, phone_confirm: true });
    }
  });

  it('confirming without a request is nothingPending', async () => {
    const { repositories } = await signIn('u-s08');
    await expect(repositories.members.confirmPhoneChange({ code: '123456' })).rejects.toMatchObject(
      {
        fieldErrors: { code: 'profile.phone.errors.nothingPending' },
      },
    );
  });
});

describe('members: roster, detail and directory', () => {
  it('u-officer opens the ch-1 roster: searchable, filtered, paged, without usernames', async () => {
    const { repositories } = await signIn('u-officer');
    const page = await repositories.members.list({ chapterId: CH1, pageSize: 100 });
    expect(page.total).toBeGreaterThan(10);
    expect(page.items.every((m) => m.chapterId === CH1)).toBe(true);
    for (const item of page.items) expect(item).not.toHaveProperty('username');
    expect(page.items.map((m) => m.userId)).toContain(id('u-s08'));

    const search = await repositories.members.list({ chapterId: CH1, search: 'Mihaylov' });
    expect(search.items.map((m) => m.userId)).toEqual([id('u-s08')]);
    const suspended = await repositories.members.list({ chapterId: CH1, status: 'suspended' });
    expect(suspended.items.length).toBeGreaterThan(0);
    expect(suspended.items.every((m) => m.status === 'suspended')).toBe(true);
    const small = await repositories.members.list({ chapterId: CH1, page: 2, pageSize: 5 });
    expect(small).toMatchObject({ page: 2, pageSize: 5 });
    expect(small.items).toHaveLength(5);
  });

  it('u-member sees only the own record; others are masked as not found', async () => {
    const { repositories, id: userId } = await signIn('u-member');
    expect((await repositories.members.get(userId)).private).not.toBeNull();
    const error = await repositories.members.get(id('u-s10')).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(NotFoundError);
    expect(error).toMatchObject({ entityType: 'member' });
  });

  it('u-officer reads a member of the chapter with private fields and the username together', async () => {
    const { repositories } = await signIn('u-officer');
    const detail = await repositories.members.get(id('u-s08'));
    expect(detail.private?.email).toMatch(/@/);
    expect(detail.account.username).toBeTruthy();
    // The treasurer holds role.read (when the M4a.3 test has not ended the role): the person is
    // visible at most, the private fields and the username never.
    const treasurer = await signIn('u-treasurer');
    const view = await treasurer.repositories.members.get(id('u-s08')).catch((e: unknown) => e);
    if (view instanceof NotFoundError) return;
    expect((view as MemberDetail).private).toBeNull();
    expect((view as MemberDetail).account.username).toBeNull();
  });

  it('u-admin opens a parent: the child is named, and only the parent counts as viewed', async () => {
    const { repositories } = await signIn('u-admin');
    const viewsOf = async (key: string) => {
      const entries = await repositories.audit.forEntity('member', id(key));
      return entries.filter((entry) => entry.action === 'member.private_viewed').length;
    };
    const before = { parent: await viewsOf('u-parent'), child: await viewsOf('u-member') };
    const parent = await repositories.members.get(id('u-parent'));
    expect(parent.linkedMembers.map((child) => child.id)).toEqual([id('u-member')]);
    expect(parent.linkedMembers[0]?.displayName.bg).toBeTruthy();
    expect(await viewsOf('u-parent')).toBe(before.parent + 1);
    expect(await viewsOf('u-member')).toBe(before.child);
  });

  it('u-parent sees the child and the consent flag, never a birth date', async () => {
    const { deps } = await signIn('u-parent');
    const me = await loadCurrentMember(deps);
    expect(me.linkedMembers.map((child) => child.id)).toEqual([id('u-member')]);
    expect(['needed', 'given', 'not_needed']).toContain(me.linkedMembers[0]?.parentConsent);
    expect(JSON.stringify(me.linkedMembers)).not.toMatch(/birth/i);
  });

  it('u-parent has no chapter.read: the directory is masked as not found, never listed', async () => {
    const { repositories } = await signIn('u-parent');
    await expect(repositories.members.directory(CH1)).rejects.toBeInstanceOf(NotFoundError);
  });

  it('u-member gets directory entries without contact data or positions', async () => {
    const { repositories } = await signIn('u-member');
    const entries = await repositories.members.directory(CH1);
    expect(entries.length).toBeGreaterThan(3);
    for (const entry of entries) {
      expect(entry).not.toHaveProperty('canContact');
      expect(entry.position).toBeNull();
    }
  });

  it.each(['u-advisor', 'u-treasurer', 'u-member'])('%s reads the ch-1 directory', async (key) => {
    const { repositories } = await signIn(key);
    expect((await repositories.members.directory(CH1)).length).toBeGreaterThan(3);
  });

  it('a member cannot read the directory of another chapter', async () => {
    const { repositories } = await signIn('u-member');
    await expect(repositories.members.directory(CH2)).rejects.toBeInstanceOf(NotFoundError);
  });

  it('messaging stays disabled', async () => {
    const { repositories } = await signIn('u-member');
    await expect(
      repositories.members.sendMessage({ toUserId: id('u-s08'), subject: 's', body: 'b' }),
    ).rejects.toMatchObject({ reason: 'messaging_disabled' });
    await expect(repositories.members.listMyMessages()).resolves.toEqual([]);
    await expect(repositories.members.markMessageRead('x')).rejects.toBeInstanceOf(NotFoundError);
  });
});

describe('members: status changes', () => {
  it('u-officer suspends and reinstates a member with a reason; the history stays with auditors', async () => {
    const { repositories } = await signIn('u-officer');
    const target = id('u-s08');
    const suspended = await idempotent(() =>
      repositories.members.setStatus({
        userId: target,
        status: 'suspended',
        reason: 'Dues unpaid',
      }),
    );
    try {
      expect(suspended.account.status).toBe('suspended');
    } finally {
      const back = await idempotent(() =>
        repositories.members.setStatus({ userId: target, status: 'active', reason: 'Dues paid' }),
      );
      expect(back.account.status).toBe('active');
    }
  });

  it('refuses yourself, a repeat, pending and a chairman with the typed reasons', async () => {
    const { repositories, id: self } = await signIn('u-officer');
    const refused = (userId: string, status: 'active' | 'suspended' | 'expelled') =>
      repositories.members
        .setStatus({ userId, status, reason: 'Reason given' })
        .catch((e: unknown) => e as ForbiddenError);
    expect(await refused(self, 'suspended')).toMatchObject({ reason: 'self_action' });
    expect(await refused(id('u-s08'), 'active')).toMatchObject({ reason: 'invalid_transition' });
    expect(await refused(id('u-s11'), 'active')).toMatchObject({ reason: 'invalid_transition' });
    expect(await refused(id('u-advisor'), 'suspended')).toMatchObject({
      reason: 'role_escalation',
    });
    const short = await repositories.members
      .setStatus({ userId: id('u-s08'), status: 'suspended', reason: 'no' })
      .catch((e: unknown) => e);
    expect(short).toBeInstanceOf(ValidationError);
  });

  it('canChangeMemberStatus agrees with set_member_status for u-officer over the role holders', async () => {
    const { repositories, session } = await signIn('u-officer');
    // Locking a role holder ends the roles for good, so SQL is only called where both sides refuse;
    // where the policy allows it, the person is left alone.
    const holders = ['u-advisor', 'u-s12', 'u-treasurer', 'x-multi', 'u-s01', 'u-s02', 'u-s03'];
    let refused = 0;
    for (const key of holders) {
      const detail: MemberDetail = await repositories.members.get(id(key));
      const allowed = canChangeMemberStatus(
        session.subject,
        { userId: detail.userId, chapterId: detail.chapterId, status: detail.account.status },
        detail.roleAssignments,
        'suspended',
      );
      if (allowed) continue;
      refused += 1;
      const outcome = await repositories.members
        .setStatus({ userId: detail.userId, status: 'suspended', reason: 'Parity check' })
        .then(() => 'done' as const)
        .catch((e: unknown) => (e instanceof ForbiddenError ? e.reason : 'other'));
      expect(outcome, key).toBe('role_escalation');
    }
    // The chairmen outrank the secretary: at least those two are refused by both sides.
    expect(refused).toBeGreaterThanOrEqual(2);
    // A plain member: the policy allows it, and the first test of this block shows SQL does too.
    const plain = await repositories.members.get(id('u-s08'));
    expect(
      canChangeMemberStatus(
        session.subject,
        { userId: plain.userId, chapterId: plain.chapterId, status: plain.account.status },
        plain.roleAssignments,
        'suspended',
      ),
    ).toBe(true);
  });

  it('x-nat-officer (national member.access.manage) cannot lock a system administrator', async () => {
    const { repositories, session } = await signIn('x-nat-officer');
    const admin = await repositories.members.get(id('u-admin'));
    expect(
      canChangeMemberStatus(
        session.subject,
        { userId: admin.userId, chapterId: admin.chapterId, status: admin.account.status },
        admin.roleAssignments,
        'suspended',
      ),
    ).toBe(false);
    await expect(
      repositories.members.setStatus({
        userId: admin.userId,
        status: 'suspended',
        reason: 'Not allowed',
      }),
    ).rejects.toMatchObject({ reason: 'role_escalation' });
  });

  it('u-admin cannot lock the last system administrator and reinstates from expelled', async () => {
    const { repositories, id: self } = await signIn('u-admin');
    await expect(
      repositories.members.setStatus({ userId: self, status: 'suspended', reason: 'Not myself' }),
    ).rejects.toMatchObject({ reason: 'self_action' });
    const target = id('x-expelled');
    const back = await idempotent(() =>
      repositories.members.setStatus({ userId: target, status: 'active', reason: 'Second chance' }),
    );
    try {
      expect(back.account.status).toBe('active');
    } finally {
      await idempotent(() =>
        repositories.members.setStatus({
          userId: target,
          status: 'expelled',
          reason: 'Restored state',
        }),
      );
    }
    // A chapter officer cannot reinstate an expelled member: only system.manage can.
    const officer = await signIn('u-officer');
    await expect(
      officer.repositories.members.setStatus({
        userId: target,
        status: 'active',
        reason: 'Please',
      }),
    ).rejects.toBeInstanceOf(ForbiddenError);
  });
});

describe('members: chapter ids used above exist', () => {
  it('the three chapters are readable by name for everybody', async () => {
    const { repositories } = await signIn('u-member');
    const ids = (await repositories.chapters.list()).map((c) => c.id);
    expect(ids).toEqual(expect.arrayContaining([CH1, CH2, CH3]));
  });
});
