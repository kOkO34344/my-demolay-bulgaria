import { describe, expect, it } from 'vitest';

import { DEMO_USER_IDS } from '@/data/mock/seed/demoAccounts';
import { db } from '@/data/store';
import { CONSENT_DOCUMENT_VERSIONS, CONSENT_KINDS } from '@/domain';
import { axeViolations, renderWithProviders, screen, summarizeViolations, within } from '@/test';

import { childClaims, parentSignsUp } from '../minorTesting';
import { ParentConsentStep } from './ParentConsentStep';

/** The demo parent stands for the parent who signed up: it is linked to the claimed child. */
async function linkedChild(kind: 'minor13' | 'minor15') {
  const { childId } = await childClaims(kind, `parent.${kind}@example.test`);
  await parentSignsUp(childId, `parent.${kind}@example.test`);
  db.update('members', DEMO_USER_IDS.parent, (m) => ({
    ...m,
    linkedMemberIds: [...m.linkedMemberIds, childId],
  }));
  // The sign-up parent account goes: the demo parent is the one acting.
  const first = db.require('members', childId, 'member').firstName.en;
  return { childId, first };
}

function renderStep(lang: 'en' | 'bg' = 'en') {
  return renderWithProviders(<ParentConsentStep />, { persona: 'parent', lang });
}

describe('ParentConsentStep', () => {
  it('lets a parent give the consent for a child under 14 with the two required boxes', async () => {
    const { childId, first } = await linkedChild('minor13');
    const { user } = renderStep();
    const section = await screen.findByRole('region', { name: `On behalf of ${first}` });
    expect(within(section).getByText(/on behalf of .*, who is under 14/)).toBeInTheDocument();
    // Not ticked: nothing is recorded.
    await user.click(within(section).getByRole('button', { name: 'Give consent' }));
    expect(await within(section).findByText('Accept the terms of use to continue.')).toBeVisible();
    expect(
      within(section).getByText(
        'Accept the privacy notice and the data protection information to continue.',
      ),
    ).toBeVisible();
    expect(
      db.require('members', childId, 'member').private.consents.some((c) => c.givenByUserId),
    ).toBe(false);

    // Two required boxes; the photo choice is not offered to a parent here.
    expect(within(section).getAllByRole('checkbox')).toHaveLength(2);
    await user.click(within(section).getByRole('checkbox', { name: /terms of use/ }));
    await user.click(within(section).getByRole('checkbox', { name: /privacy notice/ }));
    await user.click(within(section).getByRole('button', { name: 'Give consent' }));
    expect(await within(section).findByText('The consent is recorded.')).toBeVisible();
    const consents = db.require('members', childId, 'member').private.consents;
    expect(consents.length).toBeGreaterThan(0);
    expect(consents.every((c) => c.givenByUserId === DEMO_USER_IDS.parent)).toBe(true);
  });

  it('shows only the status for a child of 14 or more, with no box and no under-14 line', async () => {
    const { childId, first } = await linkedChild('minor15');
    renderStep();
    const section = await screen.findByRole('region', { name: `On behalf of ${first}` });
    expect(within(section).getByText(/is 14 or older and gives their own consent/)).toBeVisible();
    expect(within(section).queryByRole('checkbox')).not.toBeInTheDocument();
    expect(within(section).queryByRole('button', { name: 'Give consent' })).not.toBeInTheDocument();
    expect(section).not.toHaveTextContent('under 14');
    expect(
      db.require('members', childId, 'member').private.consents.some((c) => c.givenByUserId),
    ).toBe(false);
  });

  it('shows the consent as given once a parent has recorded it', async () => {
    const { childId, first } = await linkedChild('minor13');
    db.update('members', childId, (m) => ({
      ...m,
      private: {
        ...m.private,
        consents: CONSENT_KINDS.map((kind) => ({
          kind,
          version: CONSENT_DOCUMENT_VERSIONS[kind],
          acceptedAt: '2026-12-01T10:00:00.000Z',
          batchId: 'cb-test',
          givenByUserId: DEMO_USER_IDS.parent,
        })),
      },
    }));
    renderStep();
    const section = await screen.findByRole('region', { name: `On behalf of ${first}` });
    expect(within(section).getByText('The consent is recorded.')).toBeVisible();
    expect(within(section).queryByRole('checkbox')).not.toBeInTheDocument();
  });

  it('shows only first names and no contact data', async () => {
    const { first } = await linkedChild('minor13');
    renderStep();
    await screen.findByRole('region', { name: `On behalf of ${first}` });
    expect(document.body.textContent).not.toMatch(/@|\+359|\d{4}-\d{2}-\d{2}/);
  });

  it.each(['en', 'bg'] as const)('is axe clean in %s', async (lang) => {
    await linkedChild('minor13');
    const { container } = renderStep(lang);
    await screen.findAllByRole('region');
    expect(summarizeViolations(await axeViolations(container))).toEqual([]);
  });
});
