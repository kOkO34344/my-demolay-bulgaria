import { describe, expect, it } from 'vitest';

import { db } from '@/data/store';
import {
  axeViolations,
  renderWithProviders,
  screen,
  summarizeViolations,
  waitFor,
  within,
} from '@/test';

import ChapterQuestionnaireReviewPage from './ChapterQuestionnaireReviewPage';

function renderPage(
  route = '/admin/chapter-questionnaire',
  persona: 'sysadmin' | 'chapter_secretary' = 'sysadmin',
) {
  return renderWithProviders(<ChapterQuestionnaireReviewPage />, {
    route,
    path: '/admin/chapter-questionnaire',
    persona,
  });
}

describe('chapter questionnaire review', () => {
  it('refuses anyone without system.manage', async () => {
    renderPage('/admin/chapter-questionnaire', 'chapter_secretary');
    expect(await screen.findByText(/permission/i)).toBeInTheDocument();
  });

  it('lists each chapter with its number of answers and flips the switch', async () => {
    const { user } = renderPage();
    const list = await screen.findByRole('list', { name: 'Chapters and their answers' });
    const first = within(list)
      .getAllByRole('listitem')
      .find((item) => /2 answers/.test(item.textContent ?? ''));
    expect(first).toBeDefined();
    expect(within(first as HTMLElement).getByText('Needs review')).toBeInTheDocument();

    const toggle = screen.getByRole('switch', { name: 'Off' });
    await user.click(toggle);
    await waitFor(() => expect(db.getMeta('chapterQuestionnaireOn')).toBe(true));
    expect(await screen.findByRole('switch', { name: 'On' })).toBeInTheDocument();
  });

  it('shows the answers next to the chapter, applies one through the chapter update, marks it reviewed', async () => {
    const { user } = renderPage('/admin/chapter-questionnaire?chapter=ch-1');
    const table = await screen.findByRole('table');
    expect(within(table).getByRole('columnheader', { name: 'In the app now' })).toBeInTheDocument();
    const apply = within(table).getAllByRole('button', { name: /^Apply Meeting place from/ });
    expect(apply.length).toBeGreaterThanOrEqual(2);
    await user.click(apply[0] as HTMLElement);
    await waitFor(() =>
      expect(
        db
          .list('auditLog')
          .some((entry) => entry.action === 'chapter.updated' && entry.entityId === 'ch-1'),
      ).toBe(true),
    );
    const venue = db.get('chapters', 'ch-1')?.meeting?.venue;
    expect(venue?.bg).toMatch(/„Пример“/);

    // The contact email has no chapter field: nothing to apply
    expect(
      within(table).queryByRole('button', { name: /Apply Contact email/ }),
    ).not.toBeInTheDocument();
    expect(
      screen.getByRole('heading', { name: 'Events the chapter is planning' }),
    ).toBeInTheDocument();
    expect(screen.getAllByRole('link', { name: 'Create event' }).length).toBeGreaterThan(0);

    await user.click(screen.getByRole('button', { name: 'Mark as reviewed' }));
    expect(
      await screen.findByRole('button', { name: 'Remove the reviewed mark' }),
    ).toBeInTheDocument();
  });

  it('has no axe violations', async () => {
    const { container } = renderPage('/admin/chapter-questionnaire?chapter=ch-1');
    await screen.findByRole('table');
    expect(summarizeViolations(await axeViolations(container))).toEqual([]);
  });
});
