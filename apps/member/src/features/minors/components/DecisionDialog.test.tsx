import { describe, expect, it } from 'vitest';

import type { MinorReviewItem } from '@/domain/types/people';
import { axeViolations, renderWithProviders, screen, summarizeViolations, within } from '@/test';

import { childClaims, parentSignsUp } from '../minorTesting';
import { DecisionDialog } from './DecisionDialog';

const item = (over: Partial<MinorReviewItem> = {}): MinorReviewItem => ({
  childId: 'c1',
  childName: { en: 'Asen Popov', bg: 'Асен Попов' },
  childChapterId: 'ch-1',
  childAge: 13,
  parentId: 'p1',
  parentName: { en: 'Pavel Popov', bg: 'Павел Попов' },
  parentChapterId: 'ch-1',
  parentAccountExists: true,
  parentConsentGiven: false,
  parentEmailDomain: 'example.test',
  status: 'waiting_consent',
  submittedAt: '2026-12-01T10:00:00.000Z',
  ...over,
});

function renderDialog(i: MinorReviewItem, lang: 'en' | 'bg' = 'en') {
  return renderWithProviders(
    <DecisionDialog item={i} onClose={() => undefined} onDecided={() => undefined} />,
    { persona: 'sysadmin', lang },
  );
}

describe('DecisionDialog', () => {
  it('shows both sides and keeps Approve off until the status is ready', async () => {
    renderDialog(item());
    const dialog = await screen.findByRole('dialog', { name: 'Review both accounts' });
    expect(within(dialog).getByRole('heading', { name: 'Child' })).toBeVisible();
    expect(within(dialog).getByRole('heading', { name: 'Parent' })).toBeVisible();
    expect(within(dialog).getByText('13 years old')).toBeVisible();
    expect(within(dialog).getByRole('button', { name: 'Approve both' })).toBeDisabled();
    expect(dialog.textContent).not.toMatch(/@/);
  });

  it('enables Approve for a ready pair and says what it does before it acts', async () => {
    const { user } = renderDialog(item({ status: 'ready', childAge: 15 }));
    const dialog = await screen.findByRole('dialog', { name: 'Review both accounts' });
    await user.click(within(dialog).getByRole('button', { name: 'Approve both' }));
    const confirm = await screen.findByRole('alertdialog', { name: 'Approve both accounts?' });
    expect(confirm).toHaveTextContent('Both accounts become active and are linked');
  });

  it('refuses an approval the repository does not allow, with an error without names', async () => {
    const { childId } = await childClaims('minor13', 'parent.thirteen@example.test');
    await parentSignsUp(childId, 'parent.thirteen@example.test');
    // The screen is told "ready" but the parent has not given the consent: the repository refuses.
    const { user } = renderDialog(item({ childId, status: 'ready' }));
    const dialog = await screen.findByRole('dialog', { name: 'Review both accounts' });
    await user.click(within(dialog).getByRole('button', { name: 'Approve both' }));
    const confirm = await screen.findByRole('alertdialog');
    await user.click(within(confirm).getByRole('button', { name: 'Approve both' }));
    const alert = await within(confirm).findByRole('alert');
    expect(alert).toHaveTextContent('A parent must give consent first');
    expect(alert.textContent).not.toMatch(/Example|Person|@/);
  });

  it.each(['en', 'bg'] as const)(
    'is axe clean in %s, also with a confirmation open',
    async (lang) => {
      const { user } = renderDialog(item({ status: 'ready' }), lang);
      const dialog = await screen.findByRole('dialog');
      expect(summarizeViolations(await axeViolations(dialog))).toEqual([]);
      await user.click(within(dialog).getAllByRole('button')[2]!);
      const confirm = await screen.findByRole('alertdialog');
      expect(summarizeViolations(await axeViolations(confirm))).toEqual([]);
    },
  );
});
