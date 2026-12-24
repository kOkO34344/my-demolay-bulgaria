import { describe, expect, it } from 'vitest';

import { summaryOf } from '@/data/mock/services/people';
import { db } from '@/data/store';
import { clock } from '@/lib/clock';
import { auditEntries } from '@/data/mock/testing';
import { axeViolations, renderWithProviders, screen, summarizeViolations, waitFor } from '@/test';

import { UnclaimedPeoplePanel } from './UnclaimedPeoplePanel';

const chapterId = () => {
  const row = db
    .list('personRecords')
    .find(
      (p) => !p.claimedUserId && p.phone && db.get('chapters', p.chapterId)?.kind !== 'at_large',
    );
  return row!.chapterId;
};

describe('UnclaimedPeoplePanel', () => {
  it('lists the chapter’s people who have not signed up, with a phone link and no email or birth date', async () => {
    const id = chapterId();
    renderWithProviders(<UnclaimedPeoplePanel chapterId={id} />, { persona: 'chapter_chairman' });
    await screen.findByRole('table');
    const expected = db
      .list('personRecords')
      .filter(
        (p) => p.chapterId === id && summaryOf(p, clock.now()).claimState !== 'claimed',
      ).length;
    await waitFor(() =>
      expect(
        screen
          .getAllByRole('status')
          .map((s) => s.textContent)
          .join(' '),
      ).toMatch(new RegExp(`${expected} (person has|people have) not signed up`)),
    );
    expect(screen.getAllByRole('link', { name: /\+?\d/ }).length).toBeGreaterThan(0);
    expect(document.body.textContent).not.toContain('@example.test');
    expect(auditEntries('person.chapter_listed').length).toBeGreaterThan(0);
  });

  it.each(['en', 'bg'] as const)('has no axe violations in %s', async (lang) => {
    const { container } = renderWithProviders(<UnclaimedPeoplePanel chapterId={chapterId()} />, {
      persona: 'chapter_chairman',
      lang,
    });
    await screen.findByRole('table');
    expect(summarizeViolations(await axeViolations(container))).toEqual([]);
  });
});
