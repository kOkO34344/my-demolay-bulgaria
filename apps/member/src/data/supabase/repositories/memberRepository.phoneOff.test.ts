import { describe, expect, it, vi } from 'vitest';

import { createFakeSupabase } from '../testing/fakeClient';
import { createSupabaseMemberRepository } from './memberRepository';

// Email code only (DECISIONS 2026-12-23): the switch is off in this file.
vi.mock('@/lib/phoneVerification', () => ({ phoneVerificationOn: () => false }));

describe('members.requestPhoneChange with the SMS switch off', () => {
  it('saves through member_phone_set and never asks GoTrue for a code', async () => {
    const fake = createFakeSupabase({ rpc: { member_phone_set: { changed: true } } });
    const updateUser = vi.fn();
    (fake.deps.client.auth as unknown as Record<string, unknown>).updateUser = updateUser;
    const ticket = await createSupabaseMemberRepository(fake.deps).requestPhoneChange({
      phone: '0888 000 777',
    });
    expect(fake.rpcCalls('member_phone_set')).toHaveLength(1);
    expect(fake.rpcCalls('member_phone_set')[0]?.args).toMatchObject({ p_phone: '+359888000777' });
    expect(updateUser).not.toHaveBeenCalled();
    expect(ticket).toMatchObject({ phone: '+359888000777', delivery: 'saved', attemptsLeft: null });
  });
});
