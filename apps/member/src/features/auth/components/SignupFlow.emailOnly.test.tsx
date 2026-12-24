import { describe, expect, it, vi } from 'vitest';

import { DEMO_CLAIM_TOKENS } from '@/data/mock/seed';
import { db } from '@/data/store';
import { axeViolations, renderWithProviders, screen, within } from '@/test';

import InvitationSignupPage from '../pages/InvitationSignupPage';

// Email code only (DECISIONS 2026-12-23): the switch is off in this file.
vi.mock('@/lib/phoneVerification', () => ({ phoneVerificationOn: () => false }));

const PASSWORD = 'Test!Claim2026';

describe('claim signup with the SMS switch off', () => {
  it('asks for the email code only, and saves the phone unverified', async () => {
    const { user, container } = renderWithProviders(<InvitationSignupPage />, {
      route: `/invite/${DEMO_CLAIM_TOKENS.adult}`,
      path: '/invite/:token',
      persona: null,
      lang: 'en',
    });
    await screen.findByRole('heading', { level: 2, name: 'Your link' });
    await user.click(screen.getByRole('button', { name: 'Continue' }));
    await user.type(await screen.findByLabelText('Phone'), '+359 888 000 334');
    await user.type(screen.getByLabelText('Password'), PASSWORD);
    await user.type(screen.getByLabelText('Confirm password'), PASSWORD);
    await user.click(screen.getByRole('button', { name: 'Continue' }));
    await user.click(await screen.findByRole('checkbox', { name: /terms of use/ }));
    await user.click(screen.getByRole('checkbox', { name: /privacy notice/ }));
    await user.click(screen.getByRole('button', { name: 'Create account' }));

    expect(
      await screen.findByRole('heading', { level: 2, name: 'Confirm your email' }),
    ).toBeVisible();
    expect(screen.getAllByRole('textbox')).toHaveLength(1);
    expect(screen.queryByText('SMS code')).not.toBeInTheDocument();
    expect(await axeViolations(container)).toEqual([]);

    const notice = screen.getByText('Simulated codes');
    const box = notice.closest('[data-slot="info-notice"]') ?? notice.parentElement?.parentElement;
    const [emailCode] = within(box as HTMLElement).getAllByText(/^\d{6}$/);
    await user.type(screen.getByRole('textbox'), emailCode?.textContent ?? '');
    await user.click(screen.getByRole('button', { name: 'Confirm' }));

    expect(await screen.findByText('Your account is ready')).toBeInTheDocument();
    const claimed = db.list('personRecords').find((p) => p.claimedUserId)!;
    expect(db.require('members', claimed.claimedUserId!, 'member').phoneVerifiedAt).toBeNull();
  });
});
