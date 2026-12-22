import { describe, expect, it } from 'vitest';

import type { CurrentMember } from '@/domain';
import { axeViolations, renderWithProviders, screen } from '@/test';

import { PhoneVerification } from './PhoneVerification';

/** The member of the demo account, with a pending phone change as the database reports it. */
function withPending(member: CurrentMember): CurrentMember {
  return {
    ...member,
    pendingPhone: {
      phone: '+359000000777',
      expiresAt: '2026-10-12T10:30:00.000Z',
      attemptsLeft: null,
    },
  };
}

function renderPending(lang: 'en' | 'bg') {
  const probe = renderWithProviders(<div />, { persona: 'active_member', lang });
  const member = withPending(probe.session!.member);
  probe.unmount();
  return renderWithProviders(<PhoneVerification member={member} canEdit />, {
    persona: 'active_member',
    lang,
  });
}

describe('PhoneVerification with the database provider', () => {
  it('shows the pending number without a counter and without a code on screen', async () => {
    const { container } = renderPending('en');
    expect(screen.getByText('New number: +359000000777')).toBeVisible();
    expect(screen.queryByText(/attempts? left/)).not.toBeInTheDocument();
    expect(screen.queryByText(/Demo code/)).not.toBeInTheDocument();
    // The code field stays: the person types the code from the text message.
    expect(screen.getByLabelText(/Confirmation code/)).toBeVisible();
    expect(screen.getByRole('button', { name: 'Confirm number' })).toBeVisible();
    expect(await axeViolations(container)).toEqual([]);
  });

  it('is clean for accessibility in Bulgarian too', async () => {
    const { container } = renderPending('bg');
    expect(screen.getByLabelText(/Код за потвърждение/)).toBeVisible();
    expect(await axeViolations(container)).toEqual([]);
  });
});
