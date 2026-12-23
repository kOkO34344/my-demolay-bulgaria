import { describe, expect, it, vi } from 'vitest';

import {
  assembleSession,
  decodeJwtPayload,
  emitSessionEvent,
  subscribeSessionEvents,
} from './session';
import { createFakeSupabase, fail } from './testing/fakeClient';
import {
  CHAPTER_ID,
  USER_ID,
  authSessionFixture,
  fakeAccessToken,
  meFixture,
  subjectFixture,
  uuid,
} from './testing/fixtures';

const roleRow = {
  id: uuid(300),
  user_id: USER_ID,
  role: 'ch_sec',
  scope_level: 'chapter',
  chapter_ids: [CHAPTER_ID],
  member_chapter_id: CHAPTER_ID,
  source: 'manual',
  mapping_id: null,
  assigned_by: uuid(2),
  reason: 'elected',
  started_at: '2026-06-01T08:00:00+00:00',
  ended_at: null,
  ended_by: null,
  ended_reason: null,
  created_at: '2026-06-01T08:00:00+00:00',
};
const specialRow = {
  id: uuid(301),
  user_id: USER_ID,
  permission: 'event.create',
  scope_level: 'chapter',
  chapter_ids: [CHAPTER_ID],
  member_chapter_id: CHAPTER_ID,
  starts_at: '2026-06-01T00:00:00+00:00',
  ends_at: '2027-06-01T00:00:00+00:00',
  assigned_by: uuid(2),
  reason: 'helper',
  revoked_at: null,
  revoked_by: null,
  revoked_reason: null,
  created_at: '2026-06-01T08:00:00+00:00',
};

function fakeFor(me = meFixture(), subject = subjectFixture()) {
  return createFakeSupabase({
    rpc: { my_subject: subject, get_me: me },
    tables: { role_assignments_v: [roleRow], special_assignments_v: [specialRow] },
  });
}

describe('assembleSession', () => {
  it('builds the session from my_subject, get_me and the own role rows', async () => {
    const fake = fakeFor();
    const authSession = authSessionFixture();
    const session = await assembleSession(fake.deps, authSession);

    expect(session.user).toEqual({
      id: USER_ID,
      username: 'martin.georgiev',
      status: 'active',
      lastLoginAt: null,
      createdAt: '2026-12-21T10:00:00.000Z',
      mfaEnabled: false,
    });
    expect(session.member.userId).toBe(USER_ID);
    expect(session.member.private.email).toBe('martin@example.org');
    expect(session.subject.userId).toBe(USER_ID);
    expect(session.demo).toEqual({ enabled: false, override: null });
    expect(session.assignments).toEqual([
      expect.objectContaining({
        id: uuid(300),
        role: 'ch_sec',
        scope: { level: 'chapter', chapterIds: [CHAPTER_ID] },
        assignedAt: '2026-06-01T08:00:00.000Z',
        endedAt: null,
      }),
    ]);
    expect(session.specialAssignments[0]).toMatchObject({
      permission: 'event.create',
      startsAt: '2026-06-01T00:00:00.000Z',
      revokedAt: null,
    });
  });

  it('reads issuedAt from the iat of the access token and expiresAt from the session', async () => {
    const fake = fakeFor();
    const session = await assembleSession(
      fake.deps,
      authSessionFixture(USER_ID, {
        access_token: fakeAccessToken({ iat: 1_700_000_000 }),
        expires_at: 1_700_000_900,
      }),
    );
    expect(session.issuedAt).toBe(new Date(1_700_000_000_000).toISOString());
    expect(session.expiresAt).toBe(new Date(1_700_000_900_000).toISOString());
  });

  it('asks for the own open rows of both views, explicitly', async () => {
    const fake = fakeFor();
    await assembleSession(fake.deps, authSessionFixture());
    const reads = fake.calls.filter((c) => c.kind === 'from');
    expect(reads.map((c) => c.kind === 'from' && c.table).sort()).toEqual([
      'role_assignments_v',
      'special_assignments_v',
    ]);
    const roles = reads.find((c) => c.kind === 'from' && c.table === 'role_assignments_v');
    expect(roles?.kind === 'from' && roles.query.filters).toEqual([
      { op: 'eq', column: 'user_id', value: USER_ID },
      { op: 'is', column: 'ended_at', value: null },
    ]);
  });

  it('ignores the JWT claims for decisions: the subject comes from SQL', async () => {
    const fake = fakeFor(meFixture(), subjectFixture({ memberType: 'senior' }));
    const session = await assembleSession(
      fake.deps,
      authSessionFixture(USER_ID, {
        access_token: fakeAccessToken({ app_status: 'expelled', app_member_type: 'parent' }),
      }),
    );
    expect(session.subject.memberType).toBe('senior');
    expect(session.subject.accountStatus).toBe('active');
  });

  it('signs the member avatar path and leaves other values alone', async () => {
    const fake = createFakeSupabase({
      rpc: {
        my_subject: subjectFixture(),
        get_me: meFixture({ avatarUrl: `${USER_ID}/avatar/a.png` }),
      },
      tables: { role_assignments_v: [], special_assignments_v: [] },
    });
    const session = await assembleSession(fake.deps, authSessionFixture());
    expect(session.member.avatarUrl).toMatch(/^https:\/\/fake\.test\/.*avatars\/.*avatar\/a\.png/);
  });

  it('gives a null avatar when the path cannot be signed', async () => {
    const fake = createFakeSupabase({
      rpc: { my_subject: subjectFixture(), get_me: meFixture({ avatarUrl: 'x/y.png' }) },
      tables: { role_assignments_v: [], special_assignments_v: [] },
      storage: { signedUrl: () => null },
    });
    expect((await assembleSession(fake.deps, authSessionFixture())).member.avatarUrl).toBeNull();
  });

  it('reads the children of a parent with the consent flag through my_parent_children', async () => {
    const child = {
      id: uuid(5),
      displayName: { en: 'Martin', bg: 'Мартин' },
      parentConsent: 'needed',
    };
    const fake = createFakeSupabase({
      rpc: {
        my_subject: subjectFixture({ memberType: 'parent', linkedMemberIds: [uuid(5)] }),
        get_me: meFixture({ memberType: 'parent', linkedMemberIds: [uuid(5)] }),
        my_parent_children: [child],
      },
      tables: { role_assignments_v: [], special_assignments_v: [] },
    });
    const session = await assembleSession(fake.deps, authSessionFixture());
    expect(session.member.linkedMembers).toEqual([
      { id: uuid(5), displayName: child.displayName, parentConsent: 'needed' },
    ]);
    expect(session.subject.linkedMemberIds).toEqual([uuid(5)]);
  });

  it('does not call my_parent_children for a member', async () => {
    const fake = fakeFor();
    await assembleSession(fake.deps, authSessionFixture());
    expect(fake.rpcCalls('my_parent_children')).toHaveLength(0);
  });

  it('turns an account_inactive refusal into a typed error', async () => {
    const fake = createFakeSupabase({
      rpc: {
        my_subject: () =>
          fail({
            code: 'PT403',
            message: 'dbCore.errors.forbidden',
            details: null,
            hint: 'account_inactive',
          }),
        get_me: meFixture(),
      },
      tables: { role_assignments_v: [], special_assignments_v: [] },
    });
    await expect(assembleSession(fake.deps, authSessionFixture())).rejects.toMatchObject({
      code: 'forbidden',
      reason: 'account_inactive',
    });
  });

  it('reports a contract mismatch of get_me', async () => {
    const spy = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const fake = createFakeSupabase({
      rpc: { my_subject: subjectFixture(), get_me: { ...meFixture(), surprise: true } },
      tables: { role_assignments_v: [], special_assignments_v: [] },
    });
    await assembleSession(fake.deps, authSessionFixture());
    expect(spy).toHaveBeenCalledWith('contract: get_me', expect.anything());
    spy.mockRestore();
  });
});

describe('session events', () => {
  it('delivers events to subscribers until they unsubscribe', () => {
    const seen: string[] = [];
    const unsubscribe = subscribeSessionEvents((event) => seen.push(event.type));
    emitSessionEvent({ type: 'signed_out' });
    emitSessionEvent({ type: 'refreshed', userId: USER_ID });
    unsubscribe();
    emitSessionEvent({ type: 'account_inactive' });
    expect(seen).toEqual(['signed_out', 'refreshed']);
  });

  it('keeps delivering when one listener throws', () => {
    const spy = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const seen: string[] = [];
    const a = subscribeSessionEvents(() => {
      throw new Error('boom');
    });
    const b = subscribeSessionEvents((event) => seen.push(event.type));
    emitSessionEvent({ type: 'signed_out' });
    a();
    b();
    expect(seen).toEqual(['signed_out']);
    spy.mockRestore();
  });
});

describe('decodeJwtPayload', () => {
  it('decodes a payload and rejects junk', () => {
    expect(decodeJwtPayload(fakeAccessToken({ iat: 5 }))?.iat).toBe(5);
    expect(decodeJwtPayload('nope')).toBeNull();
    expect(decodeJwtPayload('a.@@@.c')).toBeNull();
  });
});
