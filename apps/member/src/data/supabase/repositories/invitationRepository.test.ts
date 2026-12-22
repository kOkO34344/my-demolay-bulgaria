import { describe, expect, it } from 'vitest';

import {
  invitationListSchema,
  invitationPreviewSchema,
  invitationViewSchema,
} from '@db/contracts/accounts';

import { ConflictError, NotFoundError } from '@/data/errors';
import { idempotent } from '@/data/requestId';

import { createFakeSupabase, fail } from '../testing/fakeClient';
import { chapterFixture, contractFixture, NOW_ISO, uuid } from '../testing/fixtures';
import { createSupabaseInvitationRepository } from './invitationRepository';

/** Any request id (a fresh UUID per user action). */
const ANY_ID = expect.any(String) as string;

const CHAPTER = uuid(100);
const chapter = chapterFixture({ id: CHAPTER, name: { en: 'Sofia', bg: 'София' } });

function view(n: number, over: Record<string, unknown> = {}) {
  return {
    id: uuid(1200 + n),
    email: `p${n}@example.org`,
    firstName: 'P',
    lastName: `L${n}`,
    memberType: 'active',
    chapterId: CHAPTER,
    demId: null,
    childDemId: null,
    invitedBy: { id: uuid(12), displayName: { en: 'Admin', bg: 'Админ' }, avatarUrl: null },
    preApproved: false,
    createdAt: NOW_ISO,
    expiresAt: NOW_ISO,
    acceptedAt: null,
    acceptedUserId: null,
    revokedAt: null,
    status: 'pending',
    ...over,
  };
}

describe('invitations', () => {
  it('lists every page, joins the chapter name and carries no token or link', async () => {
    let call = 0;
    const fake = createFakeSupabase({
      rpc: {
        chapter_list: [chapter],
        invitation_list: () =>
          contractFixture(invitationListSchema, {
            items: Array.from({ length: call++ === 0 ? 100 : 20 }, (_, i) => view(i)),
            total: 120,
          }),
      },
    });
    const items = await createSupabaseInvitationRepository(fake.deps).list();
    expect(items).toHaveLength(120);
    expect(items[0]).toMatchObject({
      chapterName: { en: 'Sofia' },
      inviter: { id: uuid(12) },
      invitedBy: uuid(12),
      token: '',
      link: '',
    });
    expect(fake.rpcCalls('invitation_list').map((c) => c.args)).toEqual([
      { p_query: { limit: 100, offset: 0 } },
      { p_query: { limit: 100, offset: 100 } },
    ]);
  });

  it('create returns the one-time link and asks the function to send the email, never the link', async () => {
    const created = contractFixture(invitationViewSchema, {
      ...view(1),
      token: 'secret-token',
      link: '/invite/secret-token',
    });
    const fake = createFakeSupabase({
      rpc: { chapter_list: [chapter], invitation_create: created },
      functions: { 'invitation-email': () => ({ queued: true }) },
    });
    const made = await idempotent(() =>
      createSupabaseInvitationRepository(fake.deps).create({
        email: 'p1@example.org',
        firstName: 'P',
        lastName: 'L1',
        memberType: 'active',
        chapterId: CHAPTER,
        demId: null,
        childDemId: null,
      }),
    );
    expect(made).toMatchObject({ token: 'secret-token', link: '/invite/secret-token' });
    expect(fake.rpcCalls('invitation_create')[0]?.args).toMatchObject({
      p: { email: 'p1@example.org', memberType: 'active', chapterId: CHAPTER },
      p_request_id: ANY_ID,
    });
    await Promise.resolve();
    const mail = fake.calls.find((c) => c.kind === 'function');
    expect(mail).toMatchObject({
      name: 'invitation-email',
      body: { invitationId: uuid(1201), token: 'secret-token' },
    });
    expect(JSON.stringify(mail)).not.toContain('/invite/');
  });

  it('create works when the email function does not exist', async () => {
    const created = contractFixture(invitationViewSchema, {
      ...view(1),
      token: 't',
      link: '/invite/t',
    });
    const fake = createFakeSupabase({
      rpc: { chapter_list: [chapter], invitation_create: created },
    });
    const made = await createSupabaseInvitationRepository(fake.deps).create({
      email: 'p1@example.org',
      firstName: 'P',
      lastName: 'L1',
      memberType: 'active',
      chapterId: CHAPTER,
      demId: null,
      childDemId: null,
    });
    expect(made.link).toBe('/invite/t');
  });

  it('revoke and resend carry the request id; a closed invitation is a conflict', async () => {
    const resent = contractFixture(invitationViewSchema, {
      ...view(2),
      token: 'new',
      link: '/invite/new',
    });
    const fake = createFakeSupabase({
      rpc: {
        chapter_list: [chapter],
        invitation_revoke: contractFixture(invitationViewSchema, view(2, { status: 'revoked' })),
        invitation_resend: resent,
      },
      env: { functionsEnabled: false },
    });
    const repo = createSupabaseInvitationRepository(fake.deps);
    expect((await idempotent(() => repo.revoke(uuid(1202)))).status).toBe('revoked');
    expect((await idempotent(() => repo.resend(uuid(1202)))).token).toBe('new');
    for (const name of ['invitation_revoke', 'invitation_resend']) {
      expect(fake.rpcCalls(name)[0]?.args).toMatchObject({
        p_id: uuid(1202),
        p_request_id: ANY_ID,
      });
    }
    await expect(repo.revoke('bad')).rejects.toBeInstanceOf(NotFoundError);

    const closed = createFakeSupabase({
      rpc: {
        invitation_resend: fail({
          code: 'PT409',
          message: 'invitations.errors.notPending',
          details: null,
          hint: null,
        }),
      },
    });
    await expect(
      createSupabaseInvitationRepository(closed.deps).resend(uuid(1202)),
    ).rejects.toBeInstanceOf(ConflictError);
  });

  it('preview sends only the token and returns exactly the six fields', async () => {
    const preview = contractFixture(invitationPreviewSchema, {
      valid: true,
      chapterName: { en: 'Sofia', bg: 'София' },
      memberType: 'active',
      inviterName: { en: 'Admin', bg: 'Админ' },
      expiresAt: NOW_ISO,
      emailHint: 'p***@example.org',
    });
    const fake = createFakeSupabase({ rpc: { invitation_preview: preview } });
    const result = await createSupabaseInvitationRepository(fake.deps).preview('the-token');
    expect(Object.keys(result).sort()).toEqual([
      'chapterName',
      'emailHint',
      'expiresAt',
      'inviterName',
      'memberType',
      'valid',
    ]);
    expect(fake.rpcCalls('invitation_preview')[0]?.args).toEqual({ p_token: 'the-token' });
  });
});
