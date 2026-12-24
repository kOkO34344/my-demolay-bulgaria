import { describe, expect, it, vi } from 'vitest';

import { NetworkError } from '@/data/errors';
import { createMockInvitationRepository } from '@/data/mock/repositories/invitationRepository';
import { DEMO_INVITATION_TOKEN } from '@/data/mock/seed';
import { signInAs } from '@/data/mock/testing';
import { db } from '@/data/store';
import { clock } from '@/lib/clock';
import { renderWithProviders, screen, waitFor, within } from '@/test';

import InvitationSignupPage from './InvitationSignupPage';

function renderInvite(token: string) {
  return renderWithProviders(<InvitationSignupPage />, {
    route: `/invite/${token}`,
    path: '/invite/:token',
    persona: null,
  });
}

type User = ReturnType<typeof renderInvite>['user'];

/** Finishes the flow: names and DeM ID, birth date, phone, password, consents, then both codes. */
async function completeInvitedSignup(user: User, demId = 'DEM-BG-10950', age = 16) {
  await user.type(screen.getByLabelText('First name'), 'Stoyan');
  await user.type(screen.getByLabelText('Last name'), 'Marinov');
  await user.type(screen.getByLabelText('DeM ID'), demId);
  await user.type(
    screen.getByLabelText(/Date of birth/),
    `${clock.now().getUTCFullYear() - age}-03-20`,
  );
  await user.click(screen.getByRole('button', { name: 'Continue' }));
  await user.type(await screen.findByLabelText('Phone'), '+359 888 000 222');
  await user.type(screen.getByLabelText('Password'), 'Test!Invite2026');
  await user.type(screen.getByLabelText('Confirm password'), 'Test!Invite2026');
  await user.click(screen.getByRole('button', { name: 'Continue' }));
  await user.click(await screen.findByRole('checkbox', { name: /terms of use/ }));
  await user.click(screen.getByRole('checkbox', { name: /privacy notice/ }));
  await user.click(screen.getByRole('button', { name: 'Create account' }));

  const notice = await screen.findByText('Simulated codes');
  const box = notice.closest('[data-slot="info-notice"]') ?? notice.parentElement?.parentElement;
  const codes = within(box as HTMLElement).getAllByText(/^\d{6}$/);
  // Both codes: the email code is required also for an invitation (row S1).
  expect(codes).toHaveLength(2);
  expect(screen.getAllByRole('textbox')).toHaveLength(2);
  const [emailCode, phoneCode] = codes;
  const [emailInput, phoneInput] = screen.getAllByRole('textbox');
  await user.type(emailInput as HTMLElement, emailCode?.textContent ?? '');
  await user.type(phoneInput as HTMLElement, phoneCode?.textContent ?? '');
  await user.click(screen.getByRole('button', { name: 'Confirm' }));
}

describe('InvitationSignupPage', () => {
  it('shows who invited them and fixes the invited details without prefilling anything', async () => {
    renderInvite(DEMO_INVITATION_TOKEN);
    expect(
      await screen.findByText(
        'Viktor Stoyanov invited you to join Sveta Sofia Chapter. Membership: Active member.',
      ),
    ).toBeInTheDocument();
    expect(
      screen.getByRole('heading', { level: 1, name: 'Accept your invitation' }),
    ).toBeInTheDocument();
    expect(screen.queryByRole('radio', { name: /Active member/ })).not.toBeInTheDocument();
    expect(screen.queryByRole('combobox', { name: 'Chapter' })).not.toBeInTheDocument();
    // Logic bug 8: nothing about the invitee is prefilled.
    expect(screen.getByLabelText('First name')).toHaveValue('');
    expect(screen.getByLabelText('Last name')).toHaveValue('');
    expect(screen.getByLabelText('DeM ID')).toHaveValue('');
    expect(screen.getByText(/open the link from your email again/)).toBeInTheDocument();
  });

  it('removes the token from the address and keeps it out of every query key', async () => {
    const { queryClient } = renderInvite(DEMO_INVITATION_TOKEN);
    await screen.findByLabelText('First name');
    await waitFor(() => expect(window.location.pathname).toBe('/signup'));
    expect(window.location.href).not.toContain(DEMO_INVITATION_TOKEN);
    const keys = JSON.stringify(
      queryClient
        .getQueryCache()
        .getAll()
        .map((q) => q.queryKey),
    );
    expect(keys).not.toContain(DEMO_INVITATION_TOKEN);
  });

  it('sends an officer’s invitee to verification', async () => {
    const { user } = renderInvite(DEMO_INVITATION_TOKEN);
    await screen.findByLabelText('First name');
    await completeInvitedSignup(user);
    expect(await screen.findByText('Your account is waiting for verification')).toBeInTheDocument();
    expect(db.get('invitations', 'inv-demo-1')?.status).toBe('accepted');
  });

  it('opens the account at once for an invitation from an approver', async () => {
    signInAs('national_coordinator');
    const invitation = await createMockInvitationRepository().create({
      email: 'mila.petrova@example.org',
      firstName: 'Mila',
      lastName: 'Petrova',
      memberType: 'active',
      chapterId: 'ch-2',
      demId: 'DEM-BG-40001',
      childDemId: null,
    });
    db.setMeta('session', null);
    const { user } = renderInvite(invitation.token ?? '');
    await screen.findByLabelText('First name');
    await completeInvitedSignup(user, 'DEM-BG-40001', 25);
    expect(await screen.findByText('Your account is ready')).toBeInTheDocument();
    const credential = db.find('credentials', (c) => c.username === 'mila.petrova@example.org')[0];
    expect(db.get('users', credential?.id ?? '')?.status).toBe('active');
  });

  it('shows the invited email address read-only, masked', async () => {
    const { user } = renderInvite(DEMO_INVITATION_TOKEN);
    await screen.findByLabelText('First name');
    await user.type(screen.getByLabelText('First name'), 'Stoyan');
    await user.type(screen.getByLabelText('Last name'), 'Marinov');
    await user.type(screen.getByLabelText('DeM ID'), 'DEM-BG-10950');
    await user.type(
      screen.getByLabelText(/Date of birth/),
      `${clock.now().getUTCFullYear() - 16}-03-20`,
    );
    await user.click(screen.getByRole('button', { name: 'Continue' }));
    expect(await screen.findByText('s***@example.org')).toBeInTheDocument();
    expect(screen.queryByLabelText('Email')).not.toBeInTheDocument();
  });

  it('explains a link that no longer works', async () => {
    renderInvite('ffffffffffffffffffffffffffffffff');
    expect(await screen.findByText("This link doesn't work")).toBeInTheDocument();
    expect(
      screen.getByText(/Ask your chapter or the national office for a new link/),
    ).toBeVisible();
    expect(screen.getByRole('link', { name: 'Create an account' })).toHaveAttribute(
      'href',
      '/signup',
    );
  });

  it('keeps the token in the address and offers a retry when the preview cannot be reached', async () => {
    const { repositories } = await import('@/data/registry');
    vi.spyOn(repositories.invitations, 'preview').mockRejectedValueOnce(new NetworkError());
    window.history.replaceState(null, '', `/invite/${DEMO_INVITATION_TOKEN}`);
    const { user } = renderInvite(DEMO_INVITATION_TOKEN);
    const retry = await screen.findByRole('button', { name: 'Try again' });
    expect(window.location.pathname).toBe(`/invite/${DEMO_INVITATION_TOKEN}`);
    await user.click(retry);
    expect(await screen.findByLabelText('First name')).toBeInTheDocument();
    await waitFor(() => expect(window.location.pathname).toBe('/signup'));
  });
});
