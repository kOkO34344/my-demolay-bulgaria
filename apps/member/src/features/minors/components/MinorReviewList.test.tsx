import { beforeEach, describe, expect, it } from 'vitest';

import { db } from '@/data/store';
import { axeViolations, renderWithProviders, screen, summarizeViolations, within } from '@/test';

import { childClaims, parentSignsUp, withoutSeededMinor } from '../minorTesting';
import { MinorReviewList } from './MinorReviewList';

function renderList(lang: 'en' | 'bg' = 'en') {
  return renderWithProviders(<MinorReviewList />, { persona: 'sysadmin', lang });
}

describe('MinorReviewList: the demo seed', () => {
  it('lists the seeded self-signup 14-year-old, who waits for a parent and for the consent', async () => {
    renderList();
    const card = await screen.findByTestId('minor-card');
    expect(within(card).getByText('Lyubomir Nedelchev')).toBeInTheDocument();
    expect(within(card).getByText('Waiting for the parent')).toBeInTheDocument();
    expect(within(card).getByText(/14 years old/)).toBeInTheDocument();
    expect(screen.getByRole('status')).toHaveTextContent('1 minor is waiting, 0 ready to review.');
  });
});

describe('MinorReviewList', () => {
  beforeEach(withoutSeededMinor);

  it('shows an empty state when no minor is waiting', async () => {
    renderList();
    expect(await screen.findByText('No minors are waiting')).toBeInTheDocument();
  });

  it('shows a 15-year-old with no parent account, as numbers and a domain only', async () => {
    await childClaims('minor15', 'parent.fifteen@example.test');
    renderList();
    const card = await screen.findByTestId('minor-card');
    expect(within(card).getByText('Waiting for the parent')).toBeInTheDocument();
    expect(within(card).getByText(/15 years old/)).toBeInTheDocument();
    expect(within(card).getByText(/an address on example\.test/)).toBeInTheDocument();
    expect(within(card).getByText('The parent has not made an account yet.')).toBeInTheDocument();
    expect(card.textContent).not.toMatch(/@|\+359|\d{4}-\d{2}-\d{2}/);
    expect(screen.getByRole('status')).toHaveTextContent('1 minor is waiting, 0 ready to review.');
  });

  it('is ready for a 15-year-old once the parent has an account, and waits for consent at 13', async () => {
    const fifteen = await childClaims('minor15', 'parent.fifteen@example.test');
    await parentSignsUp(fifteen.childId, 'parent.fifteen@example.test');
    const thirteen = await childClaims('minor13', 'parent.thirteen@example.test');
    await parentSignsUp(thirteen.childId, 'parent.thirteen@example.test');
    renderList();
    await screen.findAllByTestId('minor-card');
    const cards = screen.getAllByTestId('minor-card');
    expect(cards).toHaveLength(2);
    expect(within(cards[0]!).getByText('Ready to review')).toBeInTheDocument();
    expect(within(cards[1]!).getByText("Waiting for the parent's consent")).toBeInTheDocument();
    expect(screen.getByRole('status')).toHaveTextContent(
      '2 minors are waiting, 1 ready to review.',
    );
  });

  it('approves both after the confirmation, and the pair leaves the list', async () => {
    const { childId } = await childClaims('minor15', 'parent.fifteen@example.test');
    const { parentId } = await parentSignsUp(childId, 'parent.fifteen@example.test');
    const { user } = renderList();
    await user.click(await screen.findByRole('button', { name: /^Review both: / }));
    const dialog = await screen.findByRole('dialog', { name: 'Review both accounts' });
    await user.click(within(dialog).getByRole('button', { name: 'Approve both' }));
    const confirm = await screen.findByRole('alertdialog', { name: 'Approve both accounts?' });
    expect(confirm).toHaveTextContent('The child can sign in');
    await user.click(within(confirm).getByRole('button', { name: 'Approve both' }));
    expect(await screen.findByText('No minors are waiting')).toBeInTheDocument();
    expect(db.get('users', childId)?.status).toBe('active');
    expect(db.get('users', parentId)?.status).toBe('active');
  });

  it('keeps Approve off until the pair is ready, and Reject needs a reason', async () => {
    const { childId } = await childClaims('minor13', 'parent.thirteen@example.test');
    await parentSignsUp(childId, 'parent.thirteen@example.test');
    const { user } = renderList();
    await user.click(await screen.findByRole('button', { name: /^Review both: / }));
    const dialog = await screen.findByRole('dialog', { name: 'Review both accounts' });
    expect(within(dialog).getByRole('button', { name: 'Approve both' })).toBeDisabled();
    expect(
      within(dialog).getByText('Approve is available when both sides are ready.'),
    ).toBeVisible();

    await user.click(within(dialog).getByRole('button', { name: 'Reject both' }));
    const confirm = await screen.findByRole('alertdialog', { name: 'Reject both signups?' });
    expect(confirm).toHaveTextContent('record stays and can be claimed again');
    const submit = within(confirm).getByRole('button', { name: 'Reject both' });
    expect(submit).toBeDisabled();
    await user.type(within(confirm).getByRole('textbox'), 'abc');
    await user.click(submit);
    expect(await within(confirm).findByRole('alert')).toHaveTextContent(
      'Give a reason of at least 5 characters.',
    );
    await user.type(within(confirm).getByRole('textbox'), 'de');
    await user.click(submit);
    expect(await screen.findByText('No minors are waiting')).toBeInTheDocument();
    // The person record is never deleted: it can be claimed again.
    const person = db.list('personRecords').find((p) => p.demId && !p.claimedUserId && p.birthDate);
    expect(person).toBeTruthy();
    expect(db.list('personRecords').filter((p) => p.claimedUserId === childId)).toHaveLength(0);
  });

  it('links an existing parent to a sibling without sending anything', async () => {
    const first = await childClaims('minor15', 'parent.fifteen@example.test');
    const { parentId } = await parentSignsUp(first.childId, 'parent.fifteen@example.test');
    const second = await childClaims('minor13', 'parent.thirteen@example.test');
    const { user } = renderList();
    const link = (
      await screen.findAllByRole('button', { name: /^Link an existing parent to / })
    )[0]!;
    await user.click(link);
    const dialog = await screen.findByRole('dialog', { name: 'Link an existing parent' });
    const submit = within(dialog).getByRole('button', { name: 'Link parent' });
    expect(submit).toBeDisabled();
    await user.click(await within(dialog).findByRole('radio', { name: /Parent Example/ }));
    await user.click(submit);
    await screen.findAllByTestId('minor-card');
    expect(db.require('members', parentId, 'member').linkedMemberIds).toContain(second.childId);
  });

  it('puts no personal value in a toast, a live region or an error', async () => {
    const { childId } = await childClaims('minor15', 'parent.fifteen@example.test');
    await parentSignsUp(childId, 'parent.fifteen@example.test');
    const { user } = renderList();
    await user.click(await screen.findByRole('button', { name: /^Review both: / }));
    const dialog = await screen.findByRole('dialog', { name: 'Review both accounts' });
    await user.click(within(dialog).getByRole('button', { name: 'Approve both' }));
    const confirm = await screen.findByRole('alertdialog');
    await user.click(within(confirm).getByRole('button', { name: 'Approve both' }));
    await screen.findAllByText('Both accounts approved.');
    const live = [...document.querySelectorAll('[role="status"], [aria-live]')]
      .map((node) => node.textContent)
      .join(' ');
    expect(live).toContain('Both accounts approved.');
    expect(live).not.toMatch(/Example|Person|@/);
  });

  it.each(['en', 'bg'] as const)('is axe clean in %s', async (lang) => {
    const { childId } = await childClaims('minor15', 'parent.fifteen@example.test');
    await parentSignsUp(childId, 'parent.fifteen@example.test');
    const { container } = renderList(lang);
    await screen.findByTestId('minor-card');
    expect(summarizeViolations(await axeViolations(container))).toEqual([]);
  });
});
