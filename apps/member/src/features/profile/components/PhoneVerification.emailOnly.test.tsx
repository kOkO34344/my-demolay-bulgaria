import { describe, expect, it, vi } from 'vitest';

import type { CurrentMember } from '@/domain';
import { axeViolations, renderWithProviders, screen } from '@/test';

import { PhoneVerification } from './PhoneVerification';

// Email code only (DECISIONS 2026-12-23): the switch is off in this file.
vi.mock('@/lib/phoneVerification', () => ({ phoneVerificationOn: () => false }));

function unverified(member: CurrentMember): CurrentMember {
  return { ...member, private: { ...member.private, phoneVerifiedAt: null } };
}

describe('PhoneVerification with the SMS switch off', () => {
  it.each(['en', 'bg'] as const)(
    'saves without a code and marks the number unverified (%s)',
    async (lang) => {
      const probe = renderWithProviders(<div />, { persona: 'active_member', lang });
      const member = unverified(probe.session!.member);
      probe.unmount();
      const { container } = renderWithProviders(<PhoneVerification member={member} canEdit />, {
        persona: 'active_member',
        lang,
      });
      if (lang === 'en') {
        expect(screen.getByText('Not verified')).toBeVisible();
        expect(screen.getByRole('button', { name: 'Save number' })).toBeVisible();
        expect(screen.queryByRole('button', { name: 'Send a code' })).not.toBeInTheDocument();
        expect(screen.queryByLabelText(/Confirmation code/)).not.toBeInTheDocument();
      } else {
        expect(screen.getByText('Не е потвърден')).toBeVisible();
        expect(screen.getByRole('button', { name: 'Запази номера' })).toBeVisible();
      }
      expect(await axeViolations(container)).toEqual([]);
    },
  );
});
