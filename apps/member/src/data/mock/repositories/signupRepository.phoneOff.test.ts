import { describe, expect, it, vi } from 'vitest';

import { ValidationError } from '@/data/errors';
import { db } from '@/data/store';
import type { SignupInput } from '@/domain';

import { createMockSignupRepository } from './signupRepository';

// Email code only (DECISIONS 2026-12-23): the switch is off in this file.
vi.mock('@/lib/phoneVerification', () => ({ phoneVerificationOn: () => false }));

const signup = createMockSignupRepository();

async function input(): Promise<SignupInput> {
  const options = await signup.options();
  return {
    memberType: 'active',
    firstName: 'Email',
    lastName: 'Only',
    email: 'email.only@example.org',
    phone: '+359000000321',
    birthDate: '2008-05-05',
    chapterId: options.chapters[0]!.id,
    demId: 'DEM-EO-0001',
    childDemId: null,
    password: 'Str0ng!Passw0rd',
    consents: { privacy: true, terms: true, photo: false },
  };
}

describe('signup repository with the SMS switch off', () => {
  it('sends no phone code and verifies with the email code alone', async () => {
    const ticket = await signup.start(await input());
    expect(ticket.phoneCode).toBe(false);
    expect(ticket.simulatedPhoneCode).toBeUndefined();
    const result = await signup.verify({
      signupId: ticket.signupId,
      emailCode: ticket.simulatedEmailCode!,
    });
    expect(result.status).toBe('pending_verification');
    const member = db.list('members').find((m) => m.private.email === 'email.only@example.org')!;
    expect(member.private.phone).toBe('+359000000321');
    expect(member.phoneVerifiedAt).toBeNull();
    expect(db.list('signupRequests').find((r) => r.userId === member.userId)?.phoneVerifiedAt).toBe(
      null,
    );
  });

  it('refuses a wrong email code', async () => {
    const ticket = await signup.start({ ...(await input()), email: 'email.two@example.org' });
    await expect(
      signup.verify({ signupId: ticket.signupId, emailCode: '000000' }),
    ).rejects.toBeInstanceOf(ValidationError);
  });
});
