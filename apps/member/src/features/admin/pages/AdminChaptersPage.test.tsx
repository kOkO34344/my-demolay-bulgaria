import { toast } from 'sonner';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { auditEntries } from '@/data/mock/testing';
import { db } from '@/data/store';
import type { DemoPersonaId } from '@/domain';
import {
  axeViolations,
  fireEvent,
  renderWithProviders,
  screen,
  summarizeViolations,
  waitFor,
  within,
} from '@/test';

import AdminChaptersPage from './AdminChaptersPage';

afterEach(() => {
  toast.dismiss();
  vi.restoreAllMocks();
});

function renderPage(
  persona: DemoPersonaId = 'sysadmin',
  route = '/admin/chapters',
  lang: 'en' | 'bg' = 'en',
) {
  return renderWithProviders(<AdminChaptersPage />, {
    route,
    path: '/admin/chapters',
    persona,
    lang,
  });
}

/** The data rows of the table (the header row is skipped). */
async function dataRows() {
  await screen.findByRole('table');
  return screen.getAllByRole('row').slice(1);
}

function fill(
  scope: { getByLabelText: (l: string | RegExp) => HTMLElement },
  label: string | RegExp,
  value: string,
) {
  fireEvent.change(scope.getByLabelText(label), { target: { value } });
}

function fillNewChapter(slug: string, nameEn = 'Test Chapter') {
  const en = within(screen.getByRole('group', { name: 'English' }));
  const bg = within(screen.getByRole('group', { name: 'Bulgarian' }));
  fill(within(screen.getByRole('dialog')), /^Web address/, slug);
  fill(en, /^Name/, nameEn);
  fill(en, /^City/, 'Plovdiv');
  fill(en, /^Meeting schedule/, 'Every Friday');
  fill(en, /^Venue/, 'The hall');
  fill(bg, /^Name/, 'Тестова обител');
  fill(bg, /^City/, 'Пловдив');
  fill(bg, /^Meeting schedule/, 'Всеки петък');
  fill(bg, /^Venue/, 'Залата');
}

describe('AdminChaptersPage table', () => {
  it('lists the five chapters with the summary figures', async () => {
    renderPage();
    const rows = await dataRows();
    expect(rows).toHaveLength(5);
    const { createMockChapterRepository } =
      await import('@/data/mock/repositories/chapterRepository');
    const summaries = await createMockChapterRepository().summaries();
    const sofia = summaries.find((s) => s.chapterId === 'ch-1');
    const row = rows.find((r) => within(r).queryByText('Sveta Sofia Chapter'));
    expect(row).toBeDefined();
    const cells = within(row as HTMLElement)
      .getAllByRole('cell')
      .map((cell) => cell.textContent);
    expect(cells).toContain(String(sofia?.memberCount));
    expect(cells).toContain(String(sofia?.activeMemberCount));
    expect(screen.getByRole('status')).toHaveTextContent('5 chapters');
    expect(screen.getByRole('button', { name: 'New chapter' })).toBeEnabled();
    expect(
      screen.getByRole('link', { name: 'Open the page of Sveta Sofia Chapter' }),
    ).toBeVisible();
  });

  it('searches names in both languages and filters by status', async () => {
    const { user } = renderPage();
    await dataRows();
    await user.type(screen.getByRole('searchbox', { name: 'Search chapters' }), 'Бурга');
    await waitFor(async () => expect(await dataRows()).toHaveLength(1));
    expect(screen.getByText('Sveta Anastasia Chapter')).toBeInTheDocument();
    await user.clear(screen.getByRole('searchbox', { name: 'Search chapters' }));
    await user.type(screen.getByRole('searchbox', { name: 'Search chapters' }), 'nothing-here');
    expect(await screen.findByText('No results')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Clear filters' }));
    await waitFor(async () => expect(await dataRows()).toHaveLength(5));
    await user.click(screen.getByRole('radio', { name: 'Inactive' }));
    expect(await screen.findByText('No results')).toBeInTheDocument();
  });

  it('shows no actions to a reader who may not update chapters', async () => {
    renderPage('chapter_secretary');
    await dataRows();
    expect(screen.queryByRole('button', { name: 'New chapter' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /^Edit / })).not.toBeInTheDocument();
  });
});

describe('AdminChaptersPage create, edit and status', () => {
  it('creates a chapter that is not fictional and audits it', async () => {
    const { user } = renderPage();
    await dataRows();
    await user.click(screen.getByRole('button', { name: 'New chapter' }));
    await screen.findByRole('dialog', { name: 'New chapter' });
    fillNewChapter('test-chapter');
    await user.click(screen.getByRole('button', { name: 'Create chapter' }));
    expect(await screen.findByText('Chapter created.')).toBeInTheDocument();
    await waitFor(async () => expect(await dataRows()).toHaveLength(6));
    expect(screen.getByText('Test Chapter')).toBeInTheDocument();
    expect(db.require('chapters', 'ch-6').isFictional).toBe(false);
    expect(auditEntries('chapter.created', 'ch-6')).toHaveLength(1);
  });

  it('suggests a slug from the English name', async () => {
    const { user } = renderPage();
    await dataRows();
    await user.click(screen.getByRole('button', { name: 'New chapter' }));
    await screen.findByRole('dialog');
    fill(within(screen.getByRole('group', { name: 'English' })), /^Name/, 'Saint Anastasia');
    await user.click(screen.getByRole('button', { name: 'Suggest from English name' }));
    expect(screen.getByLabelText(/^Web address/)).toHaveValue('saint-anastasia');
  });

  it('edits the meeting schedule, audits the change and keeps the image', async () => {
    const before = db.require('chapters', 'ch-1').imageUrl;
    expect(before).not.toBeNull();
    const { user } = renderPage('sysadmin', '/admin/chapters?edit=ch-1');
    await screen.findByRole('dialog', { name: 'Edit chapter' });
    expect(await screen.findByText(/Chapter photos are not editable yet/)).toBeInTheDocument();
    fill(
      within(screen.getByRole('group', { name: 'English' })),
      /^Meeting schedule/,
      'Every Monday',
    );
    await user.click(screen.getByRole('button', { name: 'Save changes' }));
    expect(await screen.findByText('Chapter saved.')).toBeInTheDocument();
    expect(db.require('chapters', 'ch-1').meeting?.schedule.en).toBe('Every Monday');
    expect(db.require('chapters', 'ch-1').imageUrl).toBe(before);
    const entry = auditEntries('chapter.updated', 'ch-1')[0];
    expect(entry?.metadata).toMatchObject({ fields: ['meeting'] });
  });

  it('returns focus to the Edit button when the loaded edit form closes', async () => {
    // The edit form replaces a loading dialog; it still gives focus back to the row's Edit button.
    const { user } = renderPage();
    await dataRows();
    const edit = screen.getByRole('button', { name: 'Edit Sveta Sofia Chapter' });
    edit.focus();
    await user.keyboard('{Enter}');
    const dialog = await screen.findByRole('dialog', { name: 'Edit chapter' });
    await within(dialog).findByRole('button', { name: 'Save changes' });
    await waitFor(() => expect(dialog).toContainElement(document.activeElement as HTMLElement));
    await user.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    await waitFor(() => expect(edit).toHaveFocus());
  });

  it('shows the localized error for a taken slug on the slug field', async () => {
    const { user } = renderPage();
    await dataRows();
    await user.click(screen.getByRole('button', { name: 'New chapter' }));
    await screen.findByRole('dialog');
    fillNewChapter('sveta-sofia');
    await user.click(screen.getByRole('button', { name: 'Create chapter' }));
    const slug = await screen.findByLabelText(/^Web address/);
    await waitFor(() => expect(slug).toHaveAttribute('aria-invalid', 'true'));
    expect(
      screen.getByText('This address is already used by another chapter.'),
    ).toBeInTheDocument();
    expect(slug).toHaveFocus();
    expect(db.list('chapters').filter((c) => c.kind === 'chapter')).toHaveLength(5);
  });

  it('shows a field error for an empty Bulgarian name', async () => {
    const { user } = renderPage();
    await dataRows();
    await user.click(screen.getByRole('button', { name: 'New chapter' }));
    await screen.findByRole('dialog');
    fillNewChapter('test-chapter');
    fill(within(screen.getByRole('group', { name: 'Bulgarian' })), /^Name/, '');
    await user.click(screen.getByRole('button', { name: 'Create chapter' }));
    const field = within(screen.getByRole('group', { name: 'Bulgarian' })).getByLabelText(/^Name/);
    await waitFor(() => expect(field).toHaveAttribute('aria-invalid', 'true'));
    expect(db.list('chapters').filter((c) => c.kind === 'chapter')).toHaveLength(5);
  });

  it('deactivates and activates a chapter', async () => {
    const { user } = renderPage();
    await dataRows();
    const auditBefore = auditEntries('chapter.updated', 'ch-5').length;
    const name = 'Tsarevgrad Tarnov Chapter';
    await user.click(screen.getByRole('button', { name: `Deactivate ${name}` }));
    await user.click(
      within(await screen.findByRole('alertdialog')).getByRole('button', {
        name: 'Deactivate chapter',
      }),
    );
    expect(await screen.findByText('Chapter deactivated.')).toBeInTheDocument();
    expect(db.require('chapters', 'ch-5').status).toBe('inactive');
    await user.click(await screen.findByRole('button', { name: `Activate ${name}` }));
    await user.click(
      within(await screen.findByRole('alertdialog')).getByRole('button', {
        name: 'Activate chapter',
      }),
    );
    await waitFor(() => expect(db.require('chapters', 'ch-5').status).toBe('active'));
    expect(auditEntries('chapter.updated', 'ch-5')).toHaveLength(auditBefore + 2);
  });
});

describe('AdminChaptersPage language and accessibility', () => {
  it('renders in Bulgarian', async () => {
    renderPage('sysadmin', '/admin/chapters', 'bg');
    expect(await screen.findByRole('heading', { level: 2, name: 'Обители' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Нова обител' })).toBeInTheDocument();
    expect(await screen.findByText('Обител „Света София“')).toBeInTheDocument();
  });

  it.each(['en', 'bg'] as const)('has no axe violations on the table (%s)', async (lang) => {
    const { container } = renderPage('sysadmin', '/admin/chapters', lang);
    await dataRows();
    expect(summarizeViolations(await axeViolations(container))).toEqual([]);
  });

  it.each(['en', 'bg'] as const)('has no axe violations with the form open (%s)', async (lang) => {
    renderPage('sysadmin', '/admin/chapters?edit=ch-3', lang);
    await screen.findByRole('group', { name: lang === 'en' ? 'English' : 'Английски' });
    expect(summarizeViolations(await axeViolations(screen.getByRole('dialog')))).toEqual([]);
  });
});
