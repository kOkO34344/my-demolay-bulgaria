import { afterEach, describe, expect, it, vi } from 'vitest';

import { directorySchema, memberDetailSchema, memberListSchema } from '@db/contracts/foundation';

import { ConflictError, ForbiddenError, NotFoundError, ValidationError } from '@/data/errors';
import { idempotent } from '@/data/requestId';

import {
  createFakeSupabase,
  fail,
  functionHttpError,
  type FakeSupabase,
} from '../testing/fakeClient';
import {
  CHAPTER_ID,
  NOW_ISO,
  USER_ID,
  contractFixture,
  meFixture,
  notificationPreferencesFixture,
  uuid,
} from '../testing/fixtures';
import { createSupabaseMemberRepository } from './memberRepository';

afterEach(() => vi.restoreAllMocks());

const text = (en: string, bg: string = en) => ({ en, bg });
const OTHER = uuid(2);
const NEW_PHONE = '+359000000777';

/** The auth methods of the real client that the shared fake does not provide. */
function withAuth(
  fake: FakeSupabase,
  methods: {
    getUser?: () => unknown;
    updateUser?: (attrs: unknown) => unknown;
    verifyOtp?: (params: unknown) => unknown;
  },
) {
  const calls: Array<{ method: string; args: unknown }> = [];
  const auth = fake.deps.client.auth as unknown as Record<string, unknown>;
  auth.getUser = () => {
    calls.push({ method: 'getUser', args: null });
    return Promise.resolve(methods.getUser?.() ?? { data: { user: null }, error: null });
  };
  auth.updateUser = (attrs: unknown) => {
    calls.push({ method: 'updateUser', args: attrs });
    return Promise.resolve(methods.updateUser?.(attrs) ?? { data: { user: null }, error: null });
  };
  auth.verifyOtp = (params: unknown) => {
    calls.push({ method: 'verifyOtp', args: params });
    return Promise.resolve(methods.verifyOtp?.(params) ?? { data: {}, error: null });
  };
  return calls;
}

const authError = (code: string, status: number, message = code) => ({
  __isAuthError: true,
  name: 'AuthApiError',
  code,
  status,
  message,
});

function detailFixture(overrides: Record<string, unknown> = {}) {
  const me = meFixture();
  const { language: _language, ...rest } = me;
  return contractFixture(memberDetailSchema, {
    ...rest,
    userId: OTHER,
    account: { ...me.account, id: OTHER, username: 'other.person' },
    roleAssignments: [],
    specialAssignments: [],
    ...overrides,
  });
}

function summaryItem(overrides: Record<string, unknown> = {}) {
  return {
    userId: OTHER,
    username: 'other.person',
    displayName: text('Other Person', 'Друг човек'),
    avatarUrl: null,
    chapterId: CHAPTER_ID,
    status: 'active',
    memberType: 'active',
    roles: [],
    importedPosition: null,
    joinedAt: '2025-02-01',
    lastLoginAt: null,
    ...overrides,
  };
}

function directoryEntry(overrides: Record<string, unknown> = {}) {
  return {
    id: OTHER,
    displayName: text('Other Person', 'Друг човек'),
    avatarUrl: null,
    chapterId: CHAPTER_ID,
    position: null,
    positionIsDemoData: false,
    isLeader: false,
    canContact: false,
    ...overrides,
  };
}

describe('members.getMe', () => {
  it('reads the pending phone from GoTrue, with a plus, and never marks it verified', async () => {
    const fake = createFakeSupabase({ rpc: { get_me: meFixture() } });
    withAuth(fake, {
      getUser: () => ({
        data: {
          user: {
            id: USER_ID,
            phone: '359000000001',
            new_phone: '359000000777',
            phone_confirmed_at: NOW_ISO,
          },
        },
        error: null,
      }),
    });
    const me = await createSupabaseMemberRepository(fake.deps).getMe();
    expect(me.pendingPhone).toMatchObject({ phone: NEW_PHONE, attemptsLeft: null });
    expect(me.private.phone).toBe('+359000000001');
    expect(me.private.phoneVerifiedAt).toBe(NOW_ISO);
    expect(me.language).toBe('bg');
  });

  it('does not vouch for a number saved without a code: GoTrue holds another one', async () => {
    const fake = createFakeSupabase({ rpc: { get_me: meFixture() } });
    withAuth(fake, {
      getUser: () => ({
        data: { user: { id: USER_ID, phone: '359000000999', phone_confirmed_at: NOW_ISO } },
        error: null,
      }),
    });
    const me = await createSupabaseMemberRepository(fake.deps).getMe();
    expect(me.private.phone).toBe('+359000000001');
    expect(me.private.phoneVerifiedAt).toBeNull();
  });

  it('has no pending phone and no verification date without a GoTrue user', async () => {
    const fake = createFakeSupabase({ rpc: { get_me: meFixture() } });
    withAuth(fake, {});
    const me = await createSupabaseMemberRepository(fake.deps).getMe();
    expect(me.pendingPhone).toBeNull();
    expect(me.private.phoneVerifiedAt).toBeNull();
  });
});

describe('members.updateOwnProfile', () => {
  const fixture = () =>
    createFakeSupabase({
      rpc: { get_me: () => meFixture(), update_own_profile: () => ({}) },
    });

  it('sends only the four editable keys, with the request id last', async () => {
    const fake = fixture();
    withAuth(fake, {});
    const repo = createSupabaseMemberRepository(fake.deps);
    const input = {
      bio: 'Hello',
      language: 'en',
      privacy: { showInDirectory: false },
      chapterId: 'x',
      phone: '+1',
    } as unknown as Parameters<typeof repo.updateOwnProfile>[0];
    await idempotent(() => repo.updateOwnProfile(input));
    const args = fake.rpcCalls('update_own_profile')[0]?.args ?? {};
    expect(Object.keys(args)).toEqual(['p_changes', 'p_request_id']);
    expect(args.p_changes).toEqual({
      bio: 'Hello',
      language: 'en',
      privacy: { showInDirectory: false },
    });
    expect(typeof args.p_request_id).toBe('string');
    // The view model is re-read after the write.
    expect(fake.rpcCalls('get_me').length).toBeGreaterThan(0);
  });

  it('keeps the request id across the upload that comes first', async () => {
    const fake = fixture();
    withAuth(fake, {});
    const repo = createSupabaseMemberRepository(fake.deps);
    await idempotent(() => repo.updateOwnProfile({ bio: 'x', avatarUrl: PNG }));
    const upload = fake.calls.find((c) => c.kind === 'storage' && c.method === 'upload');
    expect(upload).toBeDefined();
    expect(typeof fake.rpcCalls('update_own_profile')[0]?.args.p_request_id).toBe('string');
  });

  it('uploads a new avatar to avatars/<uid>/avatar/<uuid>.<ext>, then sends the path', async () => {
    const fake = fixture();
    withAuth(fake, {});
    const repo = createSupabaseMemberRepository(fake.deps);
    await repo.updateOwnProfile({ avatarUrl: PNG });
    const upload = fake.calls.find((c) => c.kind === 'storage' && c.method === 'upload');
    if (upload?.kind !== 'storage') throw new Error('no upload');
    expect(upload.bucket).toBe('avatars');
    const path = upload.args[0] as string;
    expect(path).toMatch(new RegExp(`^${USER_ID}/avatar/[0-9a-f-]{36}\\.png$`));
    expect(fake.rpcCalls('update_own_profile')[0]?.args.p_changes).toEqual({ avatarUrl: path });
    // The upload came before the write.
    const order = fake.calls.map((c) =>
      c.kind === 'rpc' ? c.name : `${c.kind}:${c.kind === 'storage' ? c.method : ''}`,
    );
    expect(order.indexOf('storage:upload')).toBeLessThan(order.indexOf('update_own_profile'));
  });

  describe('the resized copy (avatar-resize)', () => {
    const COPY = `${USER_ID}/avatar/copy.webp`;
    const update = (fake: FakeSupabase) => {
      withAuth(fake, {});
      return createSupabaseMemberRepository(fake.deps).updateOwnProfile({ avatarUrl: PNG });
    };
    const uploadedPath = (fake: FakeSupabase) => {
      const upload = fake.calls.find((c) => c.kind === 'storage' && c.method === 'upload');
      return upload?.kind === 'storage' ? (upload.args[0] as string) : '';
    };
    const sentChanges = (fake: FakeSupabase) =>
      fake.rpcCalls('update_own_profile')[0]?.args.p_changes;
    const build = (answer: () => unknown, functionsEnabled = true) =>
      createFakeSupabase({
        env: { functionsEnabled },
        rpc: { get_me: () => meFixture(), update_own_profile: () => meFixture() },
        functions: { 'avatar-resize': answer },
      });
    const copy = () => ({ path: COPY, width: 512, height: 512, bytes: 100 });

    it('sends the uploaded path to the function and saves the path it answers', async () => {
      const fake = build(copy);
      await update(fake);
      const call = fake.calls.find((c) => c.kind === 'function');
      expect(call).toMatchObject({ name: 'avatar-resize', body: { path: uploadedPath(fake) } });
      expect(sentChanges(fake)).toEqual({ avatarUrl: COPY });
    });

    it('keeps the upload when the functions are off or not deployed', async () => {
      const off = build(copy, false);
      await update(off);
      expect(off.calls.some((c) => c.kind === 'function')).toBe(false);
      expect(sentChanges(off)).toEqual({ avatarUrl: uploadedPath(off) });

      const missing = build(() => functionHttpError(404, { message: 'Function not found' }));
      await update(missing);
      expect(sentChanges(missing)).toEqual({ avatarUrl: uploadedPath(missing) });
    });

    it('removes the upload and saves nothing when the function refuses the picture', async () => {
      const fake = build(() =>
        functionHttpError(422, {
          error: { status: 422, key: 'edgeErrors.errors.imageUnreadable' },
        }),
      );
      await expect(update(fake)).rejects.toBeInstanceOf(ValidationError);
      expect(fake.rpcCalls('update_own_profile')).toEqual([]);
      const removed = fake.calls.find((c) => c.kind === 'storage' && c.method === 'remove');
      expect(removed).toMatchObject({ args: [[uploadedPath(fake)]] });
    });

    it('removes the resized copy when the write fails', async () => {
      const fake = createFakeSupabase({
        rpc: {
          get_me: () => meFixture(),
          update_own_profile: () => fail({ code: 'PT422', message: 'dbCore.errors.invalidInput' }),
        },
        functions: { 'avatar-resize': copy },
      });
      await expect(update(fake)).rejects.toBeInstanceOf(ValidationError);
      const removed = fake.calls.find((c) => c.kind === 'storage' && c.method === 'remove');
      expect(removed).toMatchObject({ args: [[COPY]] });
    });
  });

  it('removes the upload again when the write fails', async () => {
    const fake = createFakeSupabase({
      rpc: {
        get_me: () => meFixture(),
        update_own_profile: () =>
          fail({ code: 'PT422', message: 'dbCore.errors.invalidInput', details: null, hint: null }),
      },
    });
    withAuth(fake, {});
    const repo = createSupabaseMemberRepository(fake.deps);
    await expect(repo.updateOwnProfile({ avatarUrl: PNG })).rejects.toBeInstanceOf(ValidationError);
    expect(fake.calls.some((c) => c.kind === 'storage' && c.method === 'remove')).toBe(true);
  });

  it('removes the avatar with null and never sends a signed URL back', async () => {
    const fake = fixture();
    withAuth(fake, {});
    const repo = createSupabaseMemberRepository(fake.deps);
    await repo.updateOwnProfile({ avatarUrl: null });
    expect(fake.rpcCalls('update_own_profile')[0]?.args.p_changes).toEqual({ avatarUrl: null });
    await repo.updateOwnProfile({ avatarUrl: 'https://fake.test/sign/avatars/x?token=1' });
    expect(fake.rpcCalls('update_own_profile')).toHaveLength(1);
  });
});

const PNG =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==';

describe('members phone change', () => {
  it('requests the change through GoTrue and returns an sms ticket without a code', async () => {
    const fake = createFakeSupabase();
    const calls = withAuth(fake, {});
    const repo = createSupabaseMemberRepository(fake.deps);
    const ticket = await repo.requestPhoneChange({ phone: '+359 000 000 777' });
    expect(calls.find((c) => c.method === 'updateUser')?.args).toEqual({ phone: NEW_PHONE });
    expect(ticket).toMatchObject({ phone: NEW_PHONE, attemptsLeft: null, delivery: 'sms' });
    expect(ticket).not.toHaveProperty('simulatedCode');
    const seconds = (Date.parse(ticket.expiresAt) - Date.now()) / 1000;
    expect(seconds).toBeGreaterThan(1790);
    expect(seconds).toBeLessThanOrEqual(1800);
  });

  it('turns a Bulgarian national number (leading 0) into +359, not +0', async () => {
    const fake = createFakeSupabase();
    const calls = withAuth(fake, {});
    const repo = createSupabaseMemberRepository(fake.deps);
    const ticket = await repo.requestPhoneChange({ phone: '0888 000 777' });
    expect(calls.find((c) => c.method === 'updateUser')?.args).toEqual({ phone: '+359888000777' });
    expect(ticket.phone).toBe('+359888000777');
  });

  it('maps a number that belongs to another account to phoneInUse', async () => {
    const fake = createFakeSupabase();
    withAuth(fake, { updateUser: () => ({ data: {}, error: authError('phone_exists', 422) }) });
    await expect(
      createSupabaseMemberRepository(fake.deps).requestPhoneChange({ phone: NEW_PHONE }),
    ).rejects.toMatchObject({ messageKey: 'common.errors.phoneInUse' });
    await expect(
      createSupabaseMemberRepository(fake.deps).requestPhoneChange({ phone: NEW_PHONE }),
    ).rejects.toBeInstanceOf(ConflictError);
  });

  it('confirms with the pending number of this visit, then re-reads the member', async () => {
    const fake = createFakeSupabase({ rpc: { get_me: () => meFixture() } });
    const calls = withAuth(fake, {});
    const repo = createSupabaseMemberRepository(fake.deps);
    await repo.requestPhoneChange({ phone: NEW_PHONE });
    await repo.confirmPhoneChange({ code: ' 123456 ' });
    expect(calls.find((c) => c.method === 'verifyOtp')?.args).toEqual({
      phone: NEW_PHONE,
      token: '123456',
      type: 'phone_change',
    });
    expect(fake.rpcCalls('get_me')).toHaveLength(1);
  });

  it('takes the pending number from GoTrue after a reload', async () => {
    const fake = createFakeSupabase({ rpc: { get_me: () => meFixture() } });
    const calls = withAuth(fake, {
      getUser: () => ({ data: { user: { id: USER_ID, new_phone: '359000000777' } }, error: null }),
    });
    await createSupabaseMemberRepository(fake.deps).confirmPhoneChange({ code: '123456' });
    expect(calls.find((c) => c.method === 'verifyOtp')?.args).toMatchObject({ phone: NEW_PHONE });
  });

  it('refuses a confirmation when nothing is pending', async () => {
    const fake = createFakeSupabase();
    withAuth(fake, {});
    const error = await createSupabaseMemberRepository(fake.deps)
      .confirmPhoneChange({ code: '123456' })
      .catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ValidationError);
    expect((error as ValidationError).fieldErrors).toEqual({
      code: 'profile.phone.errors.nothingPending',
    });
  });

  it('turns a wrong or expired code into one message of the phone screen', async () => {
    const fake = createFakeSupabase();
    withAuth(fake, {
      verifyOtp: () => ({ data: {}, error: authError('otp_expired', 403, 'Token has expired') }),
    });
    const repo = createSupabaseMemberRepository(fake.deps);
    await repo.requestPhoneChange({ phone: NEW_PHONE });
    const error = await repo.confirmPhoneChange({ code: '000000' }).catch((e: unknown) => e);
    expect((error as ValidationError).fieldErrors).toEqual({
      code: 'profile.phone.errors.invalidOrExpired',
    });
  });
});

describe('members.list', () => {
  it('maps the filters to p_* arguments and drops the username', async () => {
    const fake = createFakeSupabase({
      rpc: {
        list_members: () =>
          contractFixture(memberListSchema, {
            items: [summaryItem()],
            total: 1,
            page: 2,
            pageSize: 10,
          }),
      },
    });
    const page = await createSupabaseMemberRepository(fake.deps).list({
      search: ' ivan ',
      chapterId: CHAPTER_ID,
      role: 'all',
      memberType: 'active',
      status: 'all',
      page: 2,
      pageSize: 10,
    });
    expect(fake.rpcCalls('list_members')[0]?.args).toEqual({
      p_search: 'ivan',
      p_chapter_id: CHAPTER_ID,
      p_role: null,
      p_member_type: 'active',
      p_status: null,
      p_page: 2,
      p_page_size: 10,
    });
    expect(page).toMatchObject({ total: 1, page: 2, pageSize: 10 });
    expect(page.items[0]).not.toHaveProperty('username');
    expect(page.items[0]?.userId).toBe(OTHER);
  });

  it('signs avatars and shows initials (null) for a path that cannot be signed', async () => {
    const avatar = `${OTHER}/avatar/a.jpg`;
    const fake = createFakeSupabase({
      rpc: {
        list_members: () =>
          contractFixture(memberListSchema, {
            items: [
              summaryItem({ avatarUrl: avatar }),
              summaryItem({ userId: uuid(3), avatarUrl: `${uuid(3)}/avatar/b.jpg` }),
            ],
            total: 2,
            page: 1,
            pageSize: 25,
          }),
      },
      storage: {
        signedUrl: (_bucket, path) => (path === avatar ? `https://fake.test/${path}` : null),
      },
    });
    const page = await createSupabaseMemberRepository(fake.deps).list({});
    expect(page.items.map((i) => i.avatarUrl)).toEqual([`https://fake.test/${avatar}`, null]);
  });
});

describe('members.get', () => {
  it('maps a malformed id to NotFoundError without calling SQL', async () => {
    const fake = createFakeSupabase();
    await expect(createSupabaseMemberRepository(fake.deps).get('u-s01')).rejects.toBeInstanceOf(
      NotFoundError,
    );
    expect(fake.rpcCalls()).toEqual([]);
  });

  it('masks PT404 as NotFoundError(member, id)', async () => {
    const fake = createFakeSupabase({
      rpc: {
        get_member: () =>
          fail({ code: 'PT404', message: 'dbCore.errors.notFound', details: null, hint: null }),
      },
    });
    const error = await createSupabaseMemberRepository(fake.deps)
      .get(OTHER)
      .catch((e: unknown) => e);
    expect(error).toBeInstanceOf(NotFoundError);
    expect(error).toMatchObject({ entityType: 'member', entityId: OTHER });
  });

  it('hides the username together with the private block', async () => {
    const fake = createFakeSupabase({
      rpc: {
        get_member: (args: Record<string, unknown>) => {
          expect(args).toEqual({ p_user_id: OTHER });
          return detailFixture({ private: null });
        },
      },
    });
    const hidden = await createSupabaseMemberRepository(fake.deps).get(OTHER);
    expect(hidden.private).toBeNull();
    expect(hidden.account.username).toBeNull();
  });

  it('shows username and private fields when the database sends them', async () => {
    const fake = createFakeSupabase({ rpc: { get_member: detailFixture() } });
    const detail = await createSupabaseMemberRepository(fake.deps).get(OTHER);
    expect(detail.account.username).toBe('other.person');
    expect(detail.private?.email).toBe('martin@example.org');
    expect(detail.private?.phoneVerifiedAt).toBeNull();
    expect(detail.notificationPreferences).toEqual(notificationPreferencesFixture);
  });

  it('names the linked children a reader may see and skips the others', async () => {
    const child = uuid(5);
    const hidden = uuid(6);
    const fake = createFakeSupabase({
      rpc: {
        get_member: detailFixture({ memberType: 'parent', linkedMemberIds: [hidden, child] }),
      },
      tables: {
        members: [
          {
            user_id: child,
            display_name_en: 'Child One',
            display_name_bg: 'Дете едно',
            avatar_path: `${child}/avatar/a.jpg`,
          },
        ],
      },
    });
    const detail = await createSupabaseMemberRepository(fake.deps).get(OTHER);
    expect(detail.linkedMemberIds).toEqual([hidden, child]);
    expect(detail.linkedMembers).toEqual([
      { id: child, displayName: text('Child One', 'Дете едно'), avatarUrl: null },
    ]);
    // Names only: `get_member` of a child would send private data and write an audit row.
    expect(fake.rpcCalls('get_member')).toHaveLength(1);
    const read = fake.calls.find((c) => c.kind === 'from' && c.table === 'members');
    expect((read as { query: { columns: string } }).query.columns).toBe(
      'user_id, display_name_en, display_name_bg, avatar_path',
    );
  });

  it('still shows the parent when the names of the children cannot be read', async () => {
    const fake = createFakeSupabase({
      rpc: { get_member: detailFixture({ memberType: 'parent', linkedMemberIds: [uuid(5)] }) },
      tables: {
        members: () => fail({ code: '42501', message: 'denied', details: null, hint: null }),
      },
    });
    const detail = await createSupabaseMemberRepository(fake.deps).get(OTHER);
    expect(detail.linkedMemberIds).toEqual([uuid(5)]);
    expect(detail.linkedMembers).toEqual([]);
  });
});

describe('members.directory', () => {
  it('keeps the privacy-safe fields only and signs each avatar on its own', async () => {
    const good = `${OTHER}/avatar/a.jpg`;
    const bad = `${uuid(3)}/avatar/b.jpg`;
    const fake = createFakeSupabase({
      rpc: {
        directory: () =>
          contractFixture(directorySchema, [
            directoryEntry({ avatarUrl: good }),
            directoryEntry({ id: uuid(3), avatarUrl: bad, isLeader: true }),
          ]),
      },
      storage: { signedUrl: (_b, path) => (path === good ? `https://fake.test/${path}` : null) },
    });
    const entries = await createSupabaseMemberRepository(fake.deps).directory(CHAPTER_ID);
    expect(fake.rpcCalls('directory')[0]?.args).toEqual({ p_chapter_id: CHAPTER_ID });
    expect(entries.map((e) => e.avatarUrl)).toEqual([`https://fake.test/${good}`, null]);
    expect(Object.keys(entries[0] ?? {}).sort()).toEqual([
      'avatarUrl',
      'chapterId',
      'displayName',
      'id',
      'isLeader',
      'position',
      'positionIsDemoData',
    ]);
  });

  it('maps a malformed chapter id and PT404 to NotFoundError', async () => {
    const fake = createFakeSupabase({
      rpc: {
        directory: () =>
          fail({ code: 'PT404', message: 'dbCore.errors.notFound', details: null, hint: null }),
      },
    });
    const repo = createSupabaseMemberRepository(fake.deps);
    await expect(repo.directory('ch-1')).rejects.toBeInstanceOf(NotFoundError);
    await expect(repo.directory(CHAPTER_ID)).rejects.toBeInstanceOf(NotFoundError);
  });
});

describe('members.setStatus', () => {
  it('sends p_user_id, p_to, p_reason and the request id last, then re-reads the member', async () => {
    const fake = createFakeSupabase({
      rpc: { set_member_status: () => ({}), get_member: () => detailFixture() },
    });
    const detail = await idempotent(() =>
      createSupabaseMemberRepository(fake.deps).setStatus({
        userId: OTHER,
        status: 'suspended',
        reason: 'Dues unpaid',
      }),
    );
    const args = fake.rpcCalls('set_member_status')[0]?.args ?? {};
    expect(Object.keys(args)).toEqual(['p_user_id', 'p_to', 'p_reason', 'p_request_id']);
    expect(args).toMatchObject({ p_user_id: OTHER, p_to: 'suspended', p_reason: 'Dues unpaid' });
    expect(typeof args.p_request_id).toBe('string');
    expect(detail.userId).toBe(OTHER);
    expect(fake.rpcCalls().map((c) => c.name)).toEqual(['set_member_status', 'get_member']);
  });

  it.each([['self_action'], ['invalid_transition'], ['role_escalation']])(
    'maps the refusal %s to a ForbiddenError with that reason',
    async (reason) => {
      const fake = createFakeSupabase({
        rpc: {
          set_member_status: () =>
            fail({
              code: 'PT403',
              message: 'dbCore.errors.forbidden',
              details: null,
              hint: reason,
            }),
        },
      });
      const error = await createSupabaseMemberRepository(fake.deps)
        .setStatus({ userId: OTHER, status: 'active', reason: 'Because' })
        .catch((e: unknown) => e);
      expect(error).toBeInstanceOf(ForbiddenError);
      expect((error as ForbiddenError).reason).toBe(reason);
    },
  );

  it('maps the last administrator to the lastAdmin conflict', async () => {
    const fake = createFakeSupabase({
      rpc: {
        set_member_status: () =>
          fail({ code: 'PT409', message: 'dbCore.errors.lastAdmin', details: null, hint: null }),
      },
    });
    await expect(
      createSupabaseMemberRepository(fake.deps).setStatus({
        userId: OTHER,
        status: 'suspended',
        reason: 'Because',
      }),
    ).rejects.toMatchObject({ messageKey: 'dbCore.errors.lastAdmin' });
  });
});

describe('members messaging (disabled, decision 29)', () => {
  it('rejects sending, lists nothing and cannot mark a message', async () => {
    const repo = createSupabaseMemberRepository(createFakeSupabase().deps);
    await expect(
      repo.sendMessage({ toUserId: OTHER, subject: 's', body: 'b' }),
    ).rejects.toMatchObject({
      reason: 'messaging_disabled',
    });
    await expect(repo.listMyMessages()).resolves.toEqual([]);
    await expect(repo.markMessageRead('m-1')).rejects.toBeInstanceOf(NotFoundError);
  });
});
