/// <reference types="node" />
/**
 * M4a.11 integration test: invitations against the local full stack
 * (`npm run test:integration -- invitation`). The real adapter as the fixture personas: the token
 * and the link exist only in the result of create and resend, the preview is anonymous and slim.
 */
import { afterAll, describe, expect, it } from 'vitest';

import { ConflictError } from '@/data/errors';
import { idempotent } from '@/data/requestId';
import type { InvitationInput } from '@/domain';

import { anonymousDeps, closeSignIns, signInPersona } from '../testing/stackSignIn';
import { createSupabaseInvitationRepository } from './invitationRepository';

const CH1 = 'c0a00000-0000-4000-8000-000000000001';

afterAll(() => closeSignIns());

const run = Date.now().toString(36);
let counter = 0;
function invitation(): InvitationInput {
  counter += 1;
  return {
    email: `invitee.${run}.${counter}@example.org`,
    firstName: 'Invited',
    lastName: `Person${counter}`,
    memberType: 'active',
    chapterId: CH1,
    demId: null,
    childDemId: null,
  };
}

describe('invitations against the stack', () => {
  it('u-officer creates a not pre-approved invitation; the list has no token or link', async () => {
    const officer = (await signInPersona('u-officer')).repositories;
    const created = await idempotent(() => officer.invitations.create(invitation()));
    expect(created.preApproved).toBe(false);
    expect(created.token).toMatch(/\S{16,}/);
    expect(created.link).toContain(created.token);
    const list = await officer.invitations.list();
    const mine = list.find((item) => item.id === created.id);
    expect(mine).toMatchObject({
      token: '',
      link: '',
      status: 'pending',
      chapterName: expect.anything() as unknown,
    });
    expect(mine?.inviter.displayName.en.length).toBeGreaterThan(0);
  });

  it('u-national-officer creates a pre-approved invitation, and an anonymous caller previews exactly six fields', async () => {
    const admin = (await signInPersona('u-national-officer')).repositories;
    // A pre-approved invitation also names the DeM ID (SQL ignores a typed one otherwise).
    const created = await idempotent(() =>
      admin.invitations.create({ ...invitation(), demId: `DEM-IT-${run.toUpperCase()}` }),
    );
    expect(created.preApproved).toBe(true);

    const anonymous = createSupabaseInvitationRepository(anonymousDeps());
    const preview = await anonymous.preview(created.token);
    expect(Object.keys(preview).sort()).toEqual([
      'chapterName',
      'emailHint',
      'expiresAt',
      'inviterName',
      'memberType',
      'valid',
    ]);
    expect(preview.emailHint).toContain('***');
    expect(JSON.stringify(preview)).not.toContain(created.email);
  });

  it('resend gives a new link and the old one stops working; revoke ends it', async () => {
    const admin = (await signInPersona('u-admin')).repositories;
    const created = await idempotent(() => admin.invitations.create(invitation()));
    const resent = await idempotent(() => admin.invitations.resend(created.id));
    expect(resent.token).not.toBe(created.token);

    const anonymous = createSupabaseInvitationRepository(anonymousDeps());
    expect(await anonymous.preview(created.token).catch((e: unknown) => e)).toBeInstanceOf(Error);
    expect((await anonymous.preview(resent.token)).valid).toBe(true);

    const revoked = await idempotent(() => admin.invitations.revoke(created.id));
    expect(revoked.status).toBe('revoked');
    expect(
      await idempotent(() => admin.invitations.revoke(created.id)).catch((e: unknown) => e),
    ).toBeInstanceOf(ConflictError);
    expect(await anonymous.preview(resent.token).catch((e: unknown) => e)).toBeInstanceOf(Error);
  });

  it('a duplicate open invitation is a conflict', async () => {
    const admin = (await signInPersona('u-admin')).repositories;
    const input = invitation();
    await idempotent(() => admin.invitations.create(input));
    expect(
      await idempotent(() => admin.invitations.create(input)).catch((e: unknown) => e),
    ).toBeInstanceOf(ConflictError);
  });
});
