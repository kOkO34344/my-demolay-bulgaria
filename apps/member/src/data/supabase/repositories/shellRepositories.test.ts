import { afterEach, describe, expect, it, vi } from 'vitest';

import {
  ApiUnavailableError,
  AppError,
  ForbiddenError,
  NotFoundError,
  NotImplementedError,
  RateLimitedError,
  UnauthorizedError,
} from '@/data/errors';
import { createMockRepositories } from '@/data/mock';
import { withTypedErrors } from '@/data/registry';

import { createSupabaseRepositories } from '../index';
import { AUTH_STORAGE_KEY } from '../constants';
import { subscribeSessionEvents } from '../session';
import { createFakeSupabase, fail } from '../testing/fakeClient';
import {
  CHAPTER_ID,
  USER_ID,
  authSessionFixture,
  chapterDetailFixture,
  chapterFixture,
  meFixture,
  notificationFixture,
  subjectFixture,
  uuid,
} from '../testing/fixtures';
import { createSupabaseAuthRepository } from './authRepository';
import { createSupabaseChapterRepository } from './chapterRepository';
import { createSupabaseMemberRepository } from './memberRepository';
import { createSupabaseNotificationRepository } from './notificationRepository';
import { createSupabaseOnboardingRepository } from './onboardingRepository';

afterEach(() => vi.restoreAllMocks());

const accountInactive = () =>
  fail({
    code: 'PT403',
    message: 'dbCore.errors.forbidden',
    details: null,
    hint: 'account_inactive',
  });

describe('all 25 repositories', () => {
  const fake = createFakeSupabase();
  const supabase = createSupabaseRepositories(fake.deps);
  const mock = createMockRepositories();

  it('has every method of the interfaces (the mock may add demo-only helpers)', () => {
    const demoOnly = new Set(['sync.demoSample']);
    for (const key of Object.keys(mock) as Array<keyof typeof mock>) {
      const expected = Object.keys(mock[key]).filter((m) => !demoOnly.has(`${key}.${m}`));
      // `auth.onSessionEvent` is optional in the interface: only the adapter has it (M4a.5).
      const actual = Object.keys(supabase[key]).filter(
        (m) => `${key}.${m}` !== 'auth.onSessionEvent',
      );
      expect(actual.sort(), key).toEqual(expected.sort());
    }
    const count = (Object.values(supabase) as object[]).reduce(
      (n, repo) => n + Object.keys(repo).length,
      0,
    );
    expect(count).toBe(193);
  });

  const implemented = new Set([
    'auth.login',
    'auth.logout',
    'auth.getSession',
    'auth.changePassword',
    'auth.requestPasswordReset',
    'auth.resetPassword',
    'auth.onSessionEvent',
    'auth.getMfaState',
    'auth.startMfaEnrolment',
    'auth.verifyMfaEnrolment',
    'auth.challengeMfa',
    'auth.switchDemoRole',
    'members.getMe',
    'chapters.list',
    'chapters.get',
    // M4a.4: members and chapters
    'members.updateOwnProfile',
    'members.requestPhoneChange',
    'members.confirmPhoneChange',
    'members.list',
    'members.get',
    'members.directory',
    'members.setStatus',
    'members.sendMessage',
    'members.listMyMessages',
    'members.markMessageRead',
    'chapters.summaries',
    'chapters.create',
    'chapters.update',
    'posts.list',
    'posts.listManaged',
    'posts.get',
    'posts.getRelated',
    'posts.create',
    'posts.update',
    'posts.submit',
    'posts.withdraw',
    'posts.publish',
    'posts.returnToDraft',
    'posts.archive',
    'posts.restore',
    'posts.approvePublic',
    'posts.markRead',
    // M4a.8: resources
    'resources.list',
    'resources.get',
    'resources.create',
    'resources.update',
    'resources.archive',
    'resources.restore',
    'resources.download',
    'resources.readFile',
    'notifications.unreadCount',
    'notifications.list',
    'notifications.markRead',
    'notifications.markAllRead',
    // M4a.9: comms
    'notifications.getPreferences',
    'notifications.updatePreferences',
    'notifications.broadcast',
    'audit.list',
    'audit.forEntity',
    'audit.forMember',
    'audit.exportEntries',
    'onboarding.mine',
    // M4a.11: accounts
    'onboarding.submit',
    'onboarding.skip',
    'onboarding.insights',
    // The beta chapter questionnaire
    'chapterQuestionnaire.mine',
    'chapterQuestionnaire.save',
    'chapterQuestionnaire.overview',
    'chapterQuestionnaire.review',
    'chapterQuestionnaire.markReviewed',
    'chapterQuestionnaire.setEnabled',
    'signup.options',
    'signup.start',
    'signup.resend',
    'signup.verify',
    'invitations.list',
    'invitations.create',
    'invitations.revoke',
    'invitations.resend',
    'invitations.preview',
    'verifications.list',
    'verifications.decide',
    // M4a.12: helpdesk
    'helpdesk.list',
    'helpdesk.get',
    'helpdesk.create',
    'helpdesk.reply',
    'helpdesk.close',
    'helpdesk.reopen',
    'helpdesk.queueCounts',
    // M4a.7: events
    'events.list',
    'events.get',
    'events.create',
    'events.update',
    'events.publish',
    'events.cancel',
    'events.setImage',
    'events.obligatoryDayEvents',
    // M2i.5: open events and placeholders
    'events.addEvent',
    'events.fillEventDetails',
    'events.dismissPlaceholder',
    'events.myEventPrompts',
    'events.setParticipantVisibility',
    'events.setCapacity',
    'events.rsvp',
    'events.myRsvp',
    'events.listParticipants',
    'events.participantTotals',
    'events.listAttendance',
    'events.recordAttendance',
    'events.addNote',
    'events.exportCalendar',
    // M4a.10: roles, registry import and translations
    'roles.listRoleDefinitions',
    'roles.listAssignments',
    'roles.assignRole',
    'roles.removeRole',
    'roles.listSpecialAssignments',
    'roles.createSpecialAssignment',
    'roles.revokeSpecialAssignment',
    'roles.listMappings',
    'roles.createMapping',
    'roles.updateMapping',
    'roles.deleteMapping',
    'roles.previewMapping',
    'roles.listImportedPositions',
    'roles.reapplyMappings',
    'sync.getStatus',
    'sync.listJobs',
    'sync.getJob',
    'sync.createImport',
    'sync.stageRows',
    'sync.validateImport',
    'sync.applyImport',
    'sync.discardImport',
    'sync.listExceptions',
    'sync.resolveException',
    'sync.ignoreException',
    'translations.listTasks',
    'translations.updateTranslation',
    'translations.markReviewed',
    // M2d.9: the registry of people, waves, the first sign-in and minors
    'people.list',
    'people.get',
    'people.getRestricted',
    'people.update',
    'people.setWave',
    'people.listEnrichment',
    'people.listChapter',
    'waves.list',
    'waves.preview',
    'waves.open',
    'waves.remind',
    'waves.close',
    'waves.sendOne',
    'claims.mine',
    'claims.confirm',
    'claims.setStep',
    'claims.enrichment',
    'claims.submitEnrichment',
    'claims.skipEnrichment',
    'claims.chapterOptions',
    'claims.pickChapter',
    'claims.confirmBirthDate',
    'minors.list',
    'minors.decide',
    'minors.linkParent',
    'minors.giveParentConsent',
    // M2g.6: answers "not set" until the database has the setting (a stub, not a refusal)
    'helpdesk.europeCoordinatorEmail',
    // M2i.4: accept the current legal documents again
    'legal.consentStatus',
    'legal.acceptCurrent',
    'legal.parentRenew',
    // M2f.7: the dues repository on band 95 and the payment-checkout function
    'dues.myOverview',
    'dues.setPlan',
    'dues.overview',
    'dues.members',
    'dues.listPayments',
    'dues.personLedger',
    'dues.recordPayment',
    'dues.voidPayment',
    'dues.adjust',
    'dues.setRates',
    'dues.setSettings',
    'dues.exportRows',
    'dues.checkoutPrepare',
    'dues.receipt',
    'dues.startCheckout',
    // M2g.10: role tours seen
    'tours.seen',
    'tours.markSeen',
    'tours.reset',
    'usage.overview',
    'usage.breakdown',
    'usage.userDetail',
    'usage.recentSessions',
    'usage.startSession',
    'usage.track',
  ]);

  it('rejects every other method with NotImplementedError, which withTypedErrors turns into an AppError', async () => {
    const typed = withTypedErrors(supabase);
    for (const [name, repo] of Object.entries(supabase) as Array<[string, object]>) {
      for (const method of Object.keys(repo)) {
        const id = `${name}.${method}`;
        if (implemented.has(id)) continue;
        const direct = await (repo as Record<string, () => Promise<unknown>>)[method]!().catch(
          (e: unknown) => e,
        );
        expect(direct, id).toBeInstanceOf(NotImplementedError);
        expect((direct as NotImplementedError).operation, id).toBe(id);
        const wrapped = await (
          typed as unknown as Record<string, Record<string, () => Promise<unknown>>>
        )[name]![method]!().catch((e: unknown) => e);
        expect(wrapped, id).toBeInstanceOf(AppError);
      }
    }
  });
});

describe('auth', () => {
  const rpc = { my_subject: subjectFixture(), get_me: meFixture() };
  const tables = { role_assignments_v: [], special_assignments_v: [] };

  it('login signs in by trimmed lower-case email and assembles the session', async () => {
    const fake = createFakeSupabase({ rpc, tables, auth: { session: null } });
    const auth = createSupabaseAuthRepository(fake.deps);
    const session = await auth.login({
      username: '  Martin@Example.ORG ',
      password: 'pw',
      remember: false,
    });
    expect(
      fake.calls.find((c) => c.kind === 'auth' && c.method === 'signInWithPassword'),
    ).toMatchObject({
      args: { email: 'martin@example.org', password: 'pw' },
    });
    expect(session.user.id).toBe(USER_ID);
  });

  it('login stores the session where "remember" says', async () => {
    window.localStorage.clear();
    window.sessionStorage.clear();
    const fake = createFakeSupabase({ rpc, tables, auth: { session: null } });
    const auth = createSupabaseAuthRepository(fake.deps);
    await auth.login({ username: 'a@b.c', password: 'pw', remember: false });
    fake.deps.storage.setItem(AUTH_STORAGE_KEY, 'x');
    expect(window.sessionStorage.getItem(AUTH_STORAGE_KEY)).toBe('x');
    expect(window.localStorage.getItem(AUTH_STORAGE_KEY)).toBeNull();
    await auth.logout();
    await auth.login({ username: 'a@b.c', password: 'pw', remember: true });
    fake.deps.storage.setItem(AUTH_STORAGE_KEY, 'y');
    expect(window.localStorage.getItem(AUTH_STORAGE_KEY)).toBe('y');
  });

  it('login maps a wrong password and leaves no stored session', async () => {
    const { AuthApiError } = await import('@supabase/supabase-js');
    window.localStorage.setItem(AUTH_STORAGE_KEY, 'stale');
    const fake = createFakeSupabase({
      rpc,
      tables,
      auth: {
        session: null,
        signInWithPassword: () =>
          fail(new AuthApiError('Invalid login credentials', 400, 'invalid_credentials')),
      },
    });
    const auth = createSupabaseAuthRepository(fake.deps);
    const error = await auth
      .login({ username: 'a@b.c', password: 'bad', remember: true })
      .catch((e: unknown) => e);
    expect(error).toBeInstanceOf(UnauthorizedError);
    expect((error as UnauthorizedError).reason).toBe('invalid_credentials');
    expect(window.localStorage.getItem(AUTH_STORAGE_KEY)).toBeNull();
  });

  it('login maps hook refusals to the right Forbidden reason, and a rate limit to the sign-in key', async () => {
    const { AuthApiError } = await import('@supabase/supabase-js');
    for (const reason of ['account_pending', 'account_suspended', 'account_expelled']) {
      const fake = createFakeSupabase({
        rpc,
        tables,
        auth: {
          session: null,
          signInWithPassword: () => fail(new AuthApiError(reason, 403, 'unknown')),
        },
      });
      const error = await createSupabaseAuthRepository(fake.deps)
        .login({ username: 'a@b.c', password: 'x', remember: true })
        .catch((e: unknown) => e);
      expect(error).toBeInstanceOf(ForbiddenError);
      expect((error as ForbiddenError).reason).toBe(reason);
    }
    const limited = createFakeSupabase({
      rpc,
      tables,
      auth: {
        session: null,
        signInWithPassword: () => fail(new AuthApiError('slow', 429, 'over_request_rate_limit')),
      },
    });
    const error = await createSupabaseAuthRepository(limited.deps)
      .login({ username: 'a@b.c', password: 'x', remember: true })
      .catch((e: unknown) => e);
    expect(error).toBeInstanceOf(RateLimitedError);
    expect((error as RateLimitedError).messageKey).toBe('common.errors.rateLimited');
  });

  it('login signs out again when the session cannot be assembled', async () => {
    const fake = createFakeSupabase({
      rpc: { my_subject: accountInactive, get_me: meFixture() },
      tables,
      auth: { session: null },
    });
    await expect(
      createSupabaseAuthRepository(fake.deps).login({
        username: 'a@b.c',
        password: 'x',
        remember: true,
      }),
    ).rejects.toMatchObject({ reason: 'account_inactive' });
    expect(fake.calls.some((c) => c.kind === 'auth' && c.method === 'signOut')).toBe(true);
  });

  it('logout signs out locally, clears both storages and the signed-URL cache, and never throws', async () => {
    window.localStorage.setItem(AUTH_STORAGE_KEY, 'a');
    window.sessionStorage.setItem(AUTH_STORAGE_KEY, 'b');
    const fake = createFakeSupabase({ auth: { signOutError: new Error('already gone') } });
    const first = await fake.deps.signer.signMany('avatars', ['a.png']);
    await createSupabaseAuthRepository(fake.deps).logout();
    expect(fake.calls.find((c) => c.kind === 'auth' && c.method === 'signOut')).toMatchObject({
      args: { scope: 'local' },
    });
    expect(window.localStorage.getItem(AUTH_STORAGE_KEY)).toBeNull();
    expect(window.sessionStorage.getItem(AUTH_STORAGE_KEY)).toBeNull();
    fake.setSession(authSessionFixture());
    expect((await fake.deps.signer.signMany('avatars', ['a.png'])).get('a.png')).not.toBe(
      first.get('a.png'),
    );
  });

  it('getSession resolves null without a session, and never throws 401', async () => {
    const fake = createFakeSupabase({ auth: { session: null } });
    expect(await createSupabaseAuthRepository(fake.deps).getSession()).toBeNull();
    expect(fake.rpcCalls()).toHaveLength(0);
  });

  it('getSession assembles the stored session', async () => {
    const fake = createFakeSupabase({ rpc, tables });
    const session = await createSupabaseAuthRepository(fake.deps).getSession();
    expect(session?.user.id).toBe(USER_ID);
  });

  it('getSession returns null and emits account_inactive when a refresh is refused by the hook', async () => {
    const { AuthApiError } = await import('@supabase/supabase-js');
    const fake = createFakeSupabase({
      auth: { getSessionError: new AuthApiError('account_suspended', 403, 'unknown') },
    });
    const events: string[] = [];
    const unsubscribe = subscribeSessionEvents((e) => events.push(e.type));
    expect(await createSupabaseAuthRepository(fake.deps).getSession()).toBeNull();
    unsubscribe();
    expect(events).toEqual(['account_inactive']);
  });

  it('getSession ends the session when the live token is of a locked account', async () => {
    const fake = createFakeSupabase({
      rpc: { my_subject: accountInactive, get_me: meFixture() },
      tables,
    });
    const events: string[] = [];
    const unsubscribe = subscribeSessionEvents((e) => events.push(e.type));
    expect(await createSupabaseAuthRepository(fake.deps).getSession()).toBeNull();
    unsubscribe();
    expect(events).toEqual(['account_inactive']);
    expect(fake.calls.some((c) => c.kind === 'auth' && c.method === 'signOut')).toBe(true);
  });

  it('getSession lets a network failure through (the screen offers a retry)', async () => {
    const fake = createFakeSupabase({
      rpc: {
        my_subject: () => {
          throw new TypeError('Failed to fetch');
        },
        get_me: meFixture(),
      },
      tables,
    });
    await expect(createSupabaseAuthRepository(fake.deps).getSession()).rejects.toMatchObject({
      code: 'network',
    });
  });

  it('switchDemoRole is refused', async () => {
    const auth = createSupabaseAuthRepository(createFakeSupabase().deps);
    const error = await auth.switchDemoRole('sysadmin').catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ForbiddenError);
    expect((error as ForbiddenError).reason).toBe('demo_mode_disabled');
  });
});

describe('members.getMe', () => {
  it('maps get_me to the current member', async () => {
    const fake = createFakeSupabase({ rpc: { get_me: meFixture() } });
    const me = await createSupabaseMemberRepository(fake.deps).getMe();
    expect(me.userId).toBe(USER_ID);
    expect(me.account.username).toBe('martin.georgiev');
    expect(me.pendingPhone).toBeNull();
    expect(me.linkedMembers).toEqual([]);
    expect(fake.rpcCalls('get_me')).toEqual([{ name: 'get_me', args: {} }]);
  });

  it('maps a null email to an empty string', async () => {
    const base = meFixture();
    const fake = createFakeSupabase({
      rpc: { get_me: meFixture({ private: { ...base.private, email: null } }) },
    });
    expect((await createSupabaseMemberRepository(fake.deps).getMe()).private.email).toBe('');
  });
});

describe('chapters', () => {
  it('list maps chapter_list', async () => {
    const fake = createFakeSupabase({ rpc: { chapter_list: [chapterFixture()] } });
    const chapters = await createSupabaseChapterRepository(fake.deps).list();
    expect(chapters).toHaveLength(1);
    expect(chapters[0]?.id).toBe(CHAPTER_ID);
    expect(fake.rpcCalls('chapter_list')[0]?.args).toEqual({});
  });

  it('get passes p_chapter_id and keeps a null meeting', async () => {
    const fake = createFakeSupabase({
      rpc: { chapter_get: chapterDetailFixture({ meeting: null }) },
    });
    const chapter = await createSupabaseChapterRepository(fake.deps).get(CHAPTER_ID);
    expect(fake.rpcCalls('chapter_get')[0]?.args).toEqual({ p_chapter_id: CHAPTER_ID });
    expect((chapter as unknown as { meeting: unknown }).meeting).toBeNull();
    expect(chapter.memberCount).toBe(12);
  });

  it('get rejects a malformed id before calling SQL, and maps PT404', async () => {
    const fake = createFakeSupabase({
      rpc: {
        chapter_get: () =>
          fail({ code: 'PT404', message: 'dbCore.errors.notFound', details: null, hint: null }),
      },
    });
    const repo = createSupabaseChapterRepository(fake.deps);
    await expect(repo.get('ch-1')).rejects.toBeInstanceOf(NotFoundError);
    expect(fake.rpcCalls()).toHaveLength(0);
    await expect(repo.get(uuid(77))).rejects.toMatchObject({
      entityType: 'chapter',
      entityId: uuid(77),
    });
  });

  it('shows a chapter picture only when it is an absolute URL', async () => {
    const fake = createFakeSupabase({
      rpc: {
        chapter_list: [
          chapterFixture({ imageUrl: 'https://img.test/a.png' }),
          chapterFixture({ id: uuid(101), imageUrl: 'some/path.png' }),
        ],
      },
    });
    const chapters = await createSupabaseChapterRepository(fake.deps).list();
    expect(chapters.map((c) => c.imageUrl)).toEqual(['https://img.test/a.png', null]);
  });
});

describe('notifications', () => {
  it('list sends the filter, category and limit with SQL defaults, and keeps null and boolean params', async () => {
    const fake = createFakeSupabase({ rpc: { notification_list: [notificationFixture()] } });
    const repo = createSupabaseNotificationRepository(fake.deps);
    const items = await repo.list();
    expect(fake.rpcCalls('notification_list')[0]?.args).toEqual({
      p_filter: 'all',
      p_category: 'all',
      p_limit: 200,
    });
    expect(items[0]?.body).toEqual({
      kind: 'key',
      key: 'notifications.fixture.body',
      params: { name: null, flag: true },
    });
    await repo.list({ filter: 'unread', category: 'events', limit: 5 });
    expect(fake.rpcCalls('notification_list')[1]?.args).toEqual({
      p_filter: 'unread',
      p_category: 'events',
      p_limit: 5,
    });
  });

  it('unreadCount returns the number', async () => {
    const fake = createFakeSupabase({ rpc: { notification_unread_count: 3 } });
    expect(await createSupabaseNotificationRepository(fake.deps).unreadCount()).toBe(3);
  });

  it('markRead and markAllRead call their RPCs; a bad id is NotFound without a call', async () => {
    const fake = createFakeSupabase({
      rpc: { notification_mark_read: () => null, notification_mark_all_read: 4 },
    });
    const repo = createSupabaseNotificationRepository(fake.deps);
    await expect(repo.markRead(uuid(200))).resolves.toBeUndefined();
    await expect(repo.markAllRead()).resolves.toBeUndefined();
    expect(fake.rpcCalls('notification_mark_read')[0]?.args).toEqual({ p_id: uuid(200) });
    await expect(repo.markRead('n-1')).rejects.toBeInstanceOf(NotFoundError);
    expect(fake.rpcCalls('notification_mark_read')).toHaveLength(1);
  });

  it('maps account_inactive on a notification call', async () => {
    const fake = createFakeSupabase({ rpc: { notification_mark_read: accountInactive } });
    await expect(
      createSupabaseNotificationRepository(fake.deps).markRead(uuid(200)),
    ).rejects.toMatchObject({
      reason: 'account_inactive',
    });
  });
});

describe('onboarding.mine', () => {
  const status = {
    state: 'not_started',
    ageBand: '12_17',
    memberType: 'active',
    answers: null,
    questions: { interests: [], availability: [], helpOffers: [] },
  };

  it('always returns answers as an object', async () => {
    const fake = createFakeSupabase({ rpc: { onboarding_mine: status } });
    const result = await createSupabaseOnboardingRepository(fake.deps).mine();
    expect(result.answers).toEqual({ interests: [], availability: [], helpOffers: [] });
    expect(result.state).toBe('not_started');
  });

  it('keeps stored answers', async () => {
    const answers = { interests: ['a'], availability: [], helpOffers: ['b'] };
    const fake = createFakeSupabase({
      rpc: { onboarding_mine: { ...status, state: 'completed', answers } },
    });
    expect((await createSupabaseOnboardingRepository(fake.deps).mine()).answers).toEqual(answers);
  });
});

describe('request ids through withTypedErrors (AC5)', () => {
  it('a method that reads currentRequestId before its first await sees the idempotent id', async () => {
    const { currentRequestId, idempotent } = await import('@/data/requestId');
    const seen: Array<string | null> = [];
    const repositories = withTypedErrors({
      ...createMockRepositories(),
      notifications: {
        ...createMockRepositories().notifications,
        markAllRead: async () => {
          seen.push(currentRequestId());
          await Promise.resolve();
          seen.push(currentRequestId());
        },
      },
    });
    await idempotent(() => repositories.notifications.markAllRead());
    await idempotent(() => repositories.notifications.markAllRead());
    expect(seen[0]).toMatch(/^[0-9a-f-]{36}$/);
    expect(seen[2]).toMatch(/^[0-9a-f-]{36}$/);
    expect(seen[0]).not.toBe(seen[2]);
  });

  it('two audited calls in one method never share an id when the second is derived', async () => {
    const { deriveRequestId, idempotent, currentRequestId, withRequestId } =
      await import('@/data/requestId');
    const { callRpc } = await import('../rpc');
    const fake = createFakeSupabase({ rpc: { a: () => null, b: () => null } });
    await idempotent(async () => {
      // The ambient id is gone after the first await, so a method reads it first and derives.
      const base = currentRequestId()!;
      await callRpc(fake.deps, 'a', {}, { audited: true });
      await withRequestId(deriveRequestId(base, 'b'), () =>
        callRpc(fake.deps, 'b', {}, { audited: true }),
      );
    });
    const first = fake.rpcCalls('a')[0]?.args.p_request_id;
    const second = fake.rpcCalls('b')[0]?.args.p_request_id;
    expect(first).toMatch(/^[0-9a-f-]{36}$/);
    expect(second).toMatch(/^[0-9a-f-]{36}$/);
    expect(first).not.toBe(second);
  });
});

describe('functions boundary', () => {
  it('is ApiUnavailable when functions are off', async () => {
    const { invokeFunction } = await import('../functions');
    const { z } = await import('zod');
    const fake = createFakeSupabase({ env: { functionsEnabled: false } });
    await expect(invokeFunction(fake.deps, 'signup', {}, z.unknown())).rejects.toBeInstanceOf(
      ApiUnavailableError,
    );
  });
});
