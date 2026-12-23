import { describe, expect, it, vi } from 'vitest';

import { repositories } from '@/data/registry';
import { signInAs } from '@/data/mock/testing';
import { db } from '@/data/store';
import { axeViolations, renderWithProviders, screen, summarizeViolations, within } from '@/test';

import VerificationQueuePage from './VerificationQueuePage';

function renderQueue(
  persona: 'national_coordinator' | 'chapter_chairman' = 'national_coordinator',
) {
  return renderWithProviders(<VerificationQueuePage />, {
    route: '/verification',
    path: '/verification',
    persona,
  });
}

function card(name: string): HTMLElement {
  const heading = screen.getByRole('heading', { level: 2, name });
  return heading.closest('article') as HTMLElement;
}

describe('VerificationQueuePage', () => {
  it('lists pending accounts with their automatic checks', async () => {
    renderQueue();
    expect(await screen.findByText('2 accounts are waiting.')).toBeInTheDocument();
    const member = card('Lyubomir Nedelchev');
    expect(within(member).getByText('Active member')).toBeInTheDocument();
    expect(within(member).getByText(/Aged 14, which fits the member type/)).toBeInTheDocument();
    expect(within(member).getByText('No other account uses this DeM ID.')).toBeInTheDocument();
    const parent = card('Plamen Genov');
    expect(within(parent).getByText(/Child found: Konstantin Genov/)).toBeInTheDocument();
  });

  it('tells the verifier when a phone was saved without a code', async () => {
    signInAs('national_coordinator');
    const real = await repositories.verifications.list();
    vi.spyOn(repositories.verifications, 'list').mockResolvedValue(
      real.map((row) => ({ ...row, phone: '+359000000123', phoneVerifiedAt: null })),
    );
    const { user } = renderQueue();
    await screen.findByText('2 accounts are waiting.');
    await user.click(screen.getByRole('button', { name: 'Review Plamen Genov' }));
    const drawer = await screen.findByRole('dialog', { name: 'Plamen Genov' });
    expect(within(drawer).getByText('Phone not verified')).toBeInTheDocument();
  });

  it('shows no such label when the phone was confirmed', async () => {
    const { user } = renderQueue();
    await screen.findByText('2 accounts are waiting.');
    await user.click(screen.getByRole('button', { name: 'Review Plamen Genov' }));
    const drawer = await screen.findByRole('dialog', { name: 'Plamen Genov' });
    expect(within(drawer).queryByText('Phone not verified')).not.toBeInTheDocument();
  });

  it.each([
    [
      { found: false, inVerifierScope: false },
      'No member has this child’s DeM ID.'.replace('’', "'"),
    ],
    [{ found: true, inVerifierScope: false }, /outside your scope|chapter outside your scope/],
  ])('tells a missing child from one outside the scope (%j)', async (child, expected) => {
    signInAs('national_coordinator');
    const real = await repositories.verifications.list();
    vi.spyOn(repositories.verifications, 'list').mockResolvedValue(
      real.map((row) =>
        row.memberType === 'parent' ? { ...row, checks: { ...row.checks, child } } : row,
      ),
    );
    const { user } = renderQueue();
    await screen.findByText('2 accounts are waiting.');
    expect(within(card('Plamen Genov')).getByText(expected)).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Review Plamen Genov' }));
    const drawer = await screen.findByRole('dialog', { name: 'Plamen Genov' });
    expect(within(drawer).getByRole('button', { name: 'Approve' })).toBeDisabled();
  });

  it('approves an account after confirmation', async () => {
    const { user } = renderQueue();
    await screen.findByText('2 accounts are waiting.');
    await user.click(screen.getByRole('button', { name: 'Review Plamen Genov' }));
    const drawer = await screen.findByRole('dialog', { name: 'Plamen Genov' });
    await user.click(within(drawer).getByRole('button', { name: 'Approve' }));
    const confirm = await screen.findByRole('alertdialog', { name: 'Approve Plamen Genov?' });
    await user.click(within(confirm).getByRole('button', { name: 'Approve' }));
    expect(await screen.findByText('Plamen Genov approved.')).toBeInTheDocument();
    expect(await screen.findByText('1 account is waiting.')).toBeInTheDocument();
    expect(db.get('users', 'u-par4')?.status).toBe('active');
  });

  it('keeps a member under 18 in the queue, with the reason and a way to the review of minors', async () => {
    const { user } = renderQueue();
    await screen.findByText('2 accounts are waiting.');
    expect(
      within(card('Lyubomir Nedelchev')).getByText(/Under 18: a parent must be linked/),
    ).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Review Lyubomir Nedelchev' }));
    const drawer = await screen.findByRole('dialog', { name: 'Lyubomir Nedelchev' });
    expect(within(drawer).getByRole('button', { name: 'Approve' })).toBeDisabled();
    expect(within(drawer).getByRole('button', { name: 'Reject' })).toBeEnabled();
    await user.click(within(drawer).getByRole('link', { name: 'Open the review of minors' }));
    expect(await screen.findByRole('radio', { name: 'Minors and parents' })).toBeChecked();
    expect(await screen.findByText('Lyubomir Nedelchev')).toBeInTheDocument();
    expect(db.get('users', 'u-s11')?.status).toBe('pending');
  });

  it('rejects only with a reason of at least 5 characters', async () => {
    const { user } = renderQueue();
    await screen.findByText('2 accounts are waiting.');
    await user.click(screen.getByRole('button', { name: 'Review Plamen Genov' }));
    const drawer = await screen.findByRole('dialog', { name: 'Plamen Genov' });
    await user.click(within(drawer).getByRole('button', { name: 'Reject' }));
    const confirm = await screen.findByRole('alertdialog', { name: 'Reject Plamen Genov?' });
    await user.type(within(confirm).getByLabelText('Reason'), 'no');
    await user.click(within(confirm).getByRole('button', { name: 'Reject' }));
    expect(
      await within(confirm).findByText('Give a reason of at least 5 characters.'),
    ).toBeInTheDocument();
    await user.type(within(confirm).getByLabelText('Reason'), 't on the member list');
    await user.click(within(confirm).getByRole('button', { name: 'Reject' }));
    expect(await screen.findByText('Signup of Plamen Genov rejected.')).toBeInTheDocument();
    expect(db.get('users', 'u-par4')).toBeUndefined();
  });

  it('switches to the minors view and back, keeping requests the default', async () => {
    const { user } = renderQueue();
    await screen.findByText('2 accounts are waiting.');
    const minors = screen.getByRole('radio', { name: 'Minors and parents' });
    expect(screen.getByRole('radio', { name: 'Requests' })).toBeChecked();
    await user.click(minors);
    expect(await screen.findByText('1 minor is waiting, 0 ready to review.')).toBeInTheDocument();
    expect(screen.queryByText('2 accounts are waiting.')).not.toBeInTheDocument();
    await user.click(screen.getByRole('radio', { name: 'Requests' }));
    expect(await screen.findByText('2 accounts are waiting.')).toBeInTheDocument();
  });

  it('is closed to people who cannot approve accounts', async () => {
    renderQueue('chapter_chairman');
    expect(await screen.findByText("You don't have access to this page")).toBeInTheDocument();
  });

  it('has no axe violations', async () => {
    const { container } = renderQueue();
    await screen.findByText('2 accounts are waiting.');
    expect(summarizeViolations(await axeViolations(container))).toEqual([]);
  });
});
