import { describe, expect, it, vi } from 'vitest';

import type { MinorReviewItem } from '@/domain/types/people';
import { axeViolations, renderWithProviders, screen, summarizeViolations } from '@/test';

import { MinorReviewCard } from './MinorReviewCard';

const item = (over: Partial<MinorReviewItem> = {}): MinorReviewItem => ({
  childId: 'c1',
  childName: { en: 'Asen Popov', bg: 'Асен Попов' },
  childChapterId: 'ch-1',
  childAge: 15,
  parentId: null,
  parentName: null,
  parentChapterId: null,
  parentAccountExists: false,
  parentConsentGiven: false,
  parentEmailDomain: 'example.test',
  status: 'waiting_parent',
  submittedAt: '2026-12-01T10:00:00.000Z',
  ...over,
});

function renderCard(props: Partial<Parameters<typeof MinorReviewCard>[0]> = {}, lang?: 'bg') {
  return renderWithProviders(
    <MinorReviewCard
      item={item()}
      problem={null}
      onReview={vi.fn()}
      onLinkParent={vi.fn()}
      {...props}
    />,
    { lang },
  );
}

describe('MinorReviewCard', () => {
  it('shows a number, a domain and the status meaning, and no full email', () => {
    renderCard();
    expect(screen.getByText('15 years old', { exact: false })).toBeInTheDocument();
    expect(screen.getByText(/an address on example\.test/)).toBeInTheDocument();
    expect(screen.getByText(/has not signed up yet/)).toBeInTheDocument();
    expect(document.body.textContent).not.toMatch(/@/);
  });

  it('offers to link a parent only while no parent exists', () => {
    const { unmount } = renderCard();
    expect(screen.getByRole('button', { name: /Link an existing parent to/ })).toBeEnabled();
    unmount();
    renderCard({
      item: item({
        status: 'ready',
        parentId: 'p1',
        parentName: { en: 'P', bg: 'П' },
        parentChapterId: 'ch-1',
      }),
    });
    expect(
      screen.queryByRole('button', { name: /Link an existing parent/ }),
    ).not.toBeInTheDocument();
  });

  it('is disabled with the reason when a chapter is out of reach', () => {
    renderCard({ problem: 'parent' });
    const review = screen.getByRole('button', { name: /^Review both: / });
    expect(review).toBeDisabled();
    expect(review).toHaveAccessibleDescription(/not in the parent's chapter/);
  });

  it.each(['en', 'bg'] as const)('is axe clean in %s', async (lang) => {
    const { container } = renderCard({}, lang === 'bg' ? 'bg' : undefined);
    expect(summarizeViolations(await axeViolations(container))).toEqual([]);
  });
});
