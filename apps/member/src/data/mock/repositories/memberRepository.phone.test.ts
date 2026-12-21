import { describe, expect, it } from 'vitest';

import { ValidationError } from '@/data/errors';
import { db } from '@/data/store';
import { clock } from '@/lib/clock';

import { auditEntries, signInAs } from '../testing';

import {
  PHONE_CODE_ATTEMPTS,
  PHONE_CODE_TTL_MINUTES,
  createMockMemberRepository,
} from './memberRepository';

const members = createMockMemberRepository();
const NEW_PHONE = '+359 000 000 999';

async function fieldError(promise: Promise<unknown>): Promise<Record<string, string>> {
  try {
    await promise;
  } catch (error) {
    if (error instanceof ValidationError) return error.fieldErrors;
    throw error;
  }
  throw new Error('expected a ValidationError');
}

describe('member repository: verified phone change (bug 6)', () => {
  it('a request leaves the stored number and its verification untouched', async () => {
    signInAs('active_member');
    const before = await members.getMe();
    const ticket = await members.requestPhoneChange({ phone: NEW_PHONE });
    expect(ticket.simulatedCode).toMatch(/^\d{6}$/);
    expect(ticket.attemptsLeft).toBe(PHONE_CODE_ATTEMPTS);
    const after = await members.getMe();
    expect(after.private.phone).toBe(before.private.phone);
    expect(after.private.phoneVerifiedAt).toBe(before.private.phoneVerifiedAt);
    expect(after.pendingPhone).toMatchObject({
      phone: NEW_PHONE,
      attemptsLeft: PHONE_CODE_ATTEMPTS,
    });
    expect(JSON.stringify(after)).not.toContain(ticket.simulatedCode ?? '');
  });

  it('a record without phoneVerifiedAt counts as verified at joinedAt', async () => {
    signInAs('active_member');
    const me = await members.getMe();
    expect(me.private.phoneVerifiedAt?.slice(0, 10)).toBe(me.joinedAt);
  });

  it('rejects an invalid number and does not allow clearing it', async () => {
    signInAs('active_member');
    await expect(members.requestPhoneChange({ phone: 'call me maybe' })).rejects.toBeInstanceOf(
      ValidationError,
    );
    await expect(members.requestPhoneChange({ phone: '' })).rejects.toBeInstanceOf(ValidationError);
    expect((await members.getMe()).pendingPhone).toBeNull();
  });

  it('a wrong code fails and counts the attempts; the last one discards the request', async () => {
    signInAs('active_member');
    const simulatedCode =
      (await members.requestPhoneChange({ phone: NEW_PHONE })).simulatedCode ?? '';
    const wrong = simulatedCode === '000000' ? '111111' : '000000';
    const first = await fieldError(members.confirmPhoneChange({ code: wrong }));
    expect(first.code).toBe('profile.phone.errors.wrongCode');
    expect((await members.getMe()).pendingPhone?.attemptsLeft).toBe(PHONE_CODE_ATTEMPTS - 1);
    for (let i = 0; i < PHONE_CODE_ATTEMPTS - 2; i += 1) {
      await fieldError(members.confirmPhoneChange({ code: wrong }));
    }
    const last = await fieldError(members.confirmPhoneChange({ code: wrong }));
    expect(last.code).toBe('profile.phone.errors.tooManyAttempts');
    const me = await members.getMe();
    expect(me.pendingPhone).toBeNull();
    // Even the right code no longer works.
    const gone = await fieldError(members.confirmPhoneChange({ code: simulatedCode }));
    expect(gone.code).toBe('profile.phone.errors.nothingPending');
  });

  it('the correct code sets the new number and phoneVerifiedAt', async () => {
    signInAs('active_member');
    const before = await members.getMe();
    const simulatedCode =
      (await members.requestPhoneChange({ phone: NEW_PHONE })).simulatedCode ?? '';
    const me = await members.confirmPhoneChange({ code: simulatedCode });
    expect(me.private.phone).toBe(NEW_PHONE);
    expect((me.private.phoneVerifiedAt ?? '') > (before.private.phoneVerifiedAt ?? '')).toBe(true);
    expect(me.private.phoneVerifiedAt?.slice(0, 10)).toBe(clock.nowIso().slice(0, 10));
    expect(me.private.phoneVerifiedAt).not.toBe(before.private.phoneVerifiedAt);
    expect(me.pendingPhone).toBeNull();
    expect(db.get('members', 'u-member')?.pendingPhone).toBeUndefined();
  });

  it('expires after the time to live', async () => {
    signInAs('active_member');
    const ticket = await members.requestPhoneChange({ phone: NEW_PHONE });
    const { expiresAt } = ticket;
    const simulatedCode = ticket.simulatedCode ?? '';
    expect(new Date(expiresAt).getTime() - clock.now().getTime()).toBeLessThanOrEqual(
      PHONE_CODE_TTL_MINUTES * 60_000,
    );
    db.update(
      'members',
      'u-member',
      (m) => ({
        ...m,
        pendingPhone: m.pendingPhone && {
          ...m.pendingPhone,
          expiresAt: '2000-01-01T00:00:00.000Z',
        },
      }),
      'member',
    );
    expect((await members.getMe()).pendingPhone).toBeNull();
    const error = await fieldError(members.confirmPhoneChange({ code: simulatedCode }));
    expect(error.code).toBe('profile.phone.errors.expired');
  });

  it('audits both steps with field names only, never the number or the code', async () => {
    signInAs('active_member');
    const simulatedCode =
      (await members.requestPhoneChange({ phone: NEW_PHONE })).simulatedCode ?? '';
    await members.confirmPhoneChange({ code: simulatedCode });
    const entries = auditEntries('member.profile_updated', 'u-member');
    expect(entries.map((e) => e.metadata?.fields).sort()).toEqual([
      ['phone_change_requested'],
      ['phone_verified'],
    ]);
    const json = JSON.stringify(entries);
    expect(json).not.toContain('999');
    expect(json).not.toContain(simulatedCode);
  });

  it('updateOwnProfile rejects a phone like every unknown key (A4); the phone never changes', async () => {
    signInAs('active_member');
    const before = await members.getMe();
    const input = { bio: 'Hello', phone: NEW_PHONE } as Parameters<
      typeof members.updateOwnProfile
    >[0];
    await expect(members.updateOwnProfile(input)).rejects.toBeInstanceOf(ValidationError);
    const me = await members.getMe();
    expect(me.private.phone).toBe(before.private.phone);
    expect(me.bio).toBe(before.bio);
    expect(me.pendingPhone).toBeNull();
    await members.updateOwnProfile({ bio: 'Hello' });
    expect(auditEntries('member.profile_updated', 'u-member')[0]?.metadata?.fields).toEqual([
      'bio',
    ]);
  });
});
