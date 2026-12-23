import { describe, expect, it, vi } from 'vitest';

import { ValidationError } from '@/data/errors';

import { auditEntries, signInAs } from '../testing';

import { createMockMemberRepository } from './memberRepository';

// Email code only (DECISIONS 2026-12-23): the switch is off in this file.
vi.mock('@/lib/phoneVerification', () => ({ phoneVerificationOn: () => false }));

const members = createMockMemberRepository();

describe('member repository: phone change with the SMS switch off', () => {
  it('saves the number at once, unverified, with no pending change and no code', async () => {
    signInAs('active_member');
    const ticket = await members.requestPhoneChange({ phone: '+359 000 000 999' });
    expect(ticket.delivery).toBe('saved');
    expect(ticket.simulatedCode).toBeUndefined();
    const me = await members.getMe();
    expect(me.private.phone).toBe('+359 000 000 999');
    expect(me.private.phoneVerifiedAt).toBeNull();
    expect(me.pendingPhone).toBeNull();
  });

  it('still validates the number and audits the change without it', async () => {
    signInAs('active_member');
    await expect(members.requestPhoneChange({ phone: 'call me maybe' })).rejects.toBeInstanceOf(
      ValidationError,
    );
    await members.requestPhoneChange({ phone: '+359 000 000 998' });
    const entries = auditEntries('member.profile_updated');
    expect(JSON.stringify(entries)).toContain('phone_changed_unverified');
    expect(JSON.stringify(entries)).not.toContain('000000998');
  });
});
