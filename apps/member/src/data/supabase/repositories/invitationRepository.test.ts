import { afterEach, describe, expect, it, vi } from 'vitest';

import { invitationListSchema, invitationViewSchema } from '@db/contracts/accounts';

import { ConflictError, ForbiddenError, NotFoundError } from '@/data/errors';
import { idempotent } from '@/data/requestId';

import { createFakeSupabase, fail } from '../testing/fakeClient';
import { chapterFixture, contractFixture, uuid, CHAPTER_ID, NOW_ISO } from '../testing/fixtures';
import { createSupabaseInvitationRepository } from './invitationRepository';

afterEach(() => vi.restoreAllMocks());

const person = (n: number) => ({
  id: uuid(n),
  displayName: { en: `Inviter ${n}`, bg: `Покана ${n}` },
  avatarUrl: null,
});

function row(overrides: Record<string, unknown> = {}) {
  return {
    id: uuid(500),
    email: 'boyan@example.org',
    firstName: 'Boyan',
    lastName: 'Iliev',
    memberType: 'active',
    chapterId: CHAPTER_ID,
    demId: 'DEM-BG-1',
    childDemId: null,
    invitedBy: person(2),
    preApproved: false,
    createdAt: NOW_ISO,
    expiresAt: '2027-01-04T10:00:00.000Z',
    acceptedAt: null,
    acceptedUserId: null,
    revokedAt: null,
    status: 'pending',
    ...overrides,
  };
}

const view = (overrides: Record<string, unknown> = {}) =>
  contractFixture(invitationViewSchema, row(overrides));
const list = (items: unknown[], total = items.length) =>
  contractFixture(invitationListSchema, { items, total });

const input = {
  email: 'boyan@example.org',
  firstName: 'Boyan',
  lastName: 'Iliev',
  memberType: 'active' as const,
  chapterId: CHAPTER_ID,
  demId: 'DEM-BG-1',
  childDemId: null,
};

const chapters = [chapterFixture()];

describe('invitation list', () => {
  it('maps invitedBy to inviter, joins the chapter name and carries no token or link', async () => {
    const fake = createFakeSupabase({
      rpc: { chapter_list: chapters, invitation_list: list([view()]) },
    });
    const [item] = await createSupabaseInvitationRepository(fake.deps).list();
    expect(item?.inviter).toMatchObject({ id: uuid(2) });
    expect(item?.invitedBy).toBe(uuid(2));
    expect(item?.chapterName).toEqual({ en: 'Chapter One', bg: 'Първи' });
    expect(item).not.toHaveProperty('token');
    expect(item).not.toHaveProperty('link');
  });

  it('pages through every page of 100', async () => {
    const first = Array.from({ length: 100 }, (_, i) => view({ id: uuid(600 + i) }));
    const second = [view({ id: uuid(800) })];
    let call = 0;
    const fake = createFakeSupabase({
      rpc: {
        chapter_list: chapters,
        invitation_list: () => (call++ === 0 ? list(first, 101) : list(second, 101)),
      },
    });
    const items = await createSupabaseInvitationRepository(fake.deps).list();
    expect(items).toHaveLength(101);
    expect(fake.rpcCalls('invitation_list').map((c) => c.args)).toEqual([
      { p_query: { limit: 100, offset: 0 } },
      { p_query: { limit: 100, offset: 100 } },
    ]);
  });

  it('refuses a caller without the permission', async () => {
    const fake = createFakeSupabase({
      rpc: {
        chapter_list: chapters,
        invitation_list: () =>
          fail({ code: 'PT403', message: 'dbCore.errors.forbidden', details: null, hint: null }),
      },
    });
    await expect(createSupabaseInvitationRepository(fake.deps).list()).rejects.toBeInstanceOf(
      ForbiddenError,
    );
  });
});

describe('invitation create, resend and revoke', () => {
  it('create sends the body, the request id, and returns the token and link once', async () => {
    const fake = createFakeSupabase({
      env: { functionsEnabled: false },
      rpc: {
        chapter_list: chapters,
        invitation_create: view({ token: 'abc123', link: '/invite/abc123' }),
      },
    });
    const created = await idempotent(() =>
      createSupabaseInvitationRepository(fake.deps).create(input),
    );
    const call = fake.rpcCalls('invitation_create')[0];
    expect(Object.keys(call?.args ?? {})).toEqual(['p', 'p_request_id']);
    expect(call?.args.p_request_id).toMatch(/^[0-9a-f-]{36}$/);
    expect(call?.args.p).toEqual({ ...input, childDemId: null });
    expect(created).toMatchObject({ token: 'abc123', link: '/invite/abc123' });
  });

  it('drops the DeM ID that does not fit the member type', async () => {
    const fake = createFakeSupabase({
      env: { functionsEnabled: false },
      rpc: { chapter_list: chapters, invitation_create: view({ memberType: 'parent' }) },
    });
    await createSupabaseInvitationRepository(fake.deps).create({
      ...input,
      memberType: 'parent',
      demId: 'DEM-BG-9',
      childDemId: 'DEM-BG-2',
    });
    expect(fake.rpcCalls('invitation_create')[0]?.args.p).toMatchObject({
      demId: null,
      childDemId: 'DEM-BG-2',
    });
  });

  it('asks the invitation-email function with the id and the token, never a link', async () => {
    const mail = vi.fn(() => ({ queued: true }));
    const fake = createFakeSupabase({
      env: { functionsEnabled: true },
      rpc: {
        chapter_list: chapters,
        invitation_create: view({ token: 'abc123', link: '/invite/abc123' }),
      },
      functions: { 'invitation-email': mail },
    });
    await createSupabaseInvitationRepository(fake.deps).create(input);
    await vi.waitFor(() => expect(mail).toHaveBeenCalled());
    expect(mail).toHaveBeenCalledWith({ invitationId: uuid(500), token: 'abc123' });
  });

  it('works without the function: nothing is mailed and nothing fails', async () => {
    const off = createFakeSupabase({
      env: { functionsEnabled: false },
      rpc: { chapter_list: chapters, invitation_create: view({ token: 't', link: '/invite/t' }) },
    });
    await expect(createSupabaseInvitationRepository(off.deps).create(input)).resolves.toBeDefined();
    expect(off.calls.filter((c) => c.kind === 'function')).toEqual([]);
    const missing = createFakeSupabase({
      env: { functionsEnabled: true },
      rpc: { chapter_list: chapters, invitation_create: view({ token: 't', link: '/invite/t' }) },
    });
    await expect(
      createSupabaseInvitationRepository(missing.deps).create(input),
    ).resolves.toBeDefined();
  });

  it('maps the duplicate refusals to the typed conflicts', async () => {
    const fake = createFakeSupabase({
      rpc: {
        chapter_list: chapters,
        invitation_create: () =>
          fail({
            code: 'PT409',
            message: 'invitations.errors.alreadyInvited',
            details: null,
            hint: null,
          }),
      },
    });
    const error = await createSupabaseInvitationRepository(fake.deps)
      .create(input)
      .catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ConflictError);
    expect(error).toMatchObject({ reasonKey: 'invitations.errors.alreadyInvited' });
  });

  it('resend returns the new token and link and mails the token', async () => {
    const mail = vi.fn(() => ({ queued: true }));
    const fake = createFakeSupabase({
      env: { functionsEnabled: true },
      rpc: {
        chapter_list: chapters,
        invitation_resend: view({ token: 'new456', link: '/invite/new456' }),
      },
      functions: { 'invitation-email': mail },
    });
    const renewed = await idempotent(() =>
      createSupabaseInvitationRepository(fake.deps).resend(uuid(500)),
    );
    expect(fake.rpcCalls('invitation_resend')[0]?.args).toMatchObject({ p_id: uuid(500) });
    expect(fake.rpcCalls('invitation_resend')[0]?.args.p_request_id).toBeTruthy();
    expect(renewed.token).toBe('new456');
    await vi.waitFor(() =>
      expect(mail).toHaveBeenCalledWith({ invitationId: uuid(500), token: 'new456' }),
    );
  });

  it('revoke returns no token, and a malformed id is not found', async () => {
    const fake = createFakeSupabase({
      rpc: { chapter_list: chapters, invitation_revoke: view({ status: 'revoked' }) },
    });
    const repo = createSupabaseInvitationRepository(fake.deps);
    const revoked = await repo.revoke(uuid(500));
    expect(revoked).not.toHaveProperty('token');
    await expect(repo.revoke('inv-1')).rejects.toBeInstanceOf(NotFoundError);
    await expect(repo.resend('inv-1')).rejects.toBeInstanceOf(NotFoundError);
  });
});

describe('invitation preview', () => {
  it('is anonymous, sends only the token and returns the fields', async () => {
    const preview = {
      valid: true,
      chapterName: { en: 'Chapter One', bg: 'Първи' },
      memberType: 'active',
      inviterName: { en: 'Inviter', bg: 'Покана' },
      expiresAt: '2027-01-04T10:00:00.000Z',
      emailHint: 'b***@example.org',
    };
    const fake = createFakeSupabase({
      auth: { session: null },
      rpc: { invitation_preview: preview },
    });
    const result = await createSupabaseInvitationRepository(fake.deps).preview('tok-123');
    // The claim fields the database leaves out (an older answer) take the staff defaults.
    expect(result).toEqual({
      ...preview,
      kind: 'staff',
      needsBirthDate: false,
      isMinor: false,
      underParentConsentAge: false,
      requiresParentEmail: false,
      firstName: null,
    });
    expect(fake.rpcCalls('invitation_preview')[0]?.args).toEqual({ p_token: 'tok-123' });
    expect(fake.calls.some((c) => c.kind === 'auth')).toBe(false);
  });

  it('maps the claim fields of a claim invitation and has no first name', async () => {
    const preview = {
      valid: true,
      chapterName: { en: 'Chapter One', bg: 'Първи' },
      memberType: 'active',
      inviterName: { en: 'Inviter', bg: 'Покана' },
      expiresAt: '2027-01-04T10:00:00.000Z',
      emailHint: 'b***@example.org',
      kind: 'minor_claim',
      needsBirthDate: true,
      isMinor: true,
      underParentConsentAge: true,
      requiresParentEmail: true,
    };
    const fake = createFakeSupabase({
      auth: { session: null },
      rpc: { invitation_preview: preview },
    });
    const result = await createSupabaseInvitationRepository(fake.deps).preview('tok-123');
    expect(result).toEqual({ ...preview, firstName: null });
    for (const key of ['birthDate', 'phone', 'address']) expect(result).not.toHaveProperty(key);
  });

  it('answers not found for a link that does not work, without the token in the error', async () => {
    const fake = createFakeSupabase({
      rpc: {
        invitation_preview: () =>
          fail({
            code: 'PT404',
            message: 'invitations.errors.invalidLink',
            details: null,
            hint: null,
          }),
      },
    });
    const error = await createSupabaseInvitationRepository(fake.deps)
      .preview('secret-token')
      .catch((e: unknown) => e);
    expect(error).toBeInstanceOf(NotFoundError);
    expect(JSON.stringify(error)).not.toContain('secret-token');
    expect(String((error as Error).message)).not.toContain('secret-token');
  });
});
