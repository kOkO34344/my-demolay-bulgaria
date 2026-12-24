import { toast } from 'sonner';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type * as EnvModule from '@/lib/env';

import { ApiUnavailableError, ValidationError } from '@/data/errors';
import { repositories } from '@/data/registry';
import { db } from '@/data/store';
import type { DemoPersonaId } from '@/domain';
import {
  axeViolations,
  renderWithProviders,
  screen,
  summarizeViolations,
  waitFor,
  within,
} from '@/test';

import ResourcesPage from './ResourcesPage';

// jsdom has no canvas: the reader's pdf.js engine is replaced by a fake two-page document.
vi.mock('../reader/pdfEngine', () => ({
  openPdf: vi.fn(() =>
    Promise.resolve({
      pageCount: 2,
      pageSize: () => Promise.resolve({ width: 400, height: 600 }),
      render: () => ({ promise: Promise.resolve(), cancel: () => {} }),
      destroy: () => Promise.resolve(),
    }),
  ),
}));

const build = vi.hoisted(() => ({ functionsEnabled: false }));
vi.mock('@/lib/env', async (importOriginal) => {
  const actual = await importOriginal<typeof EnvModule>();
  return {
    ...actual,
    env: {
      ...actual.env,
      get functionsEnabled() {
        return build.functionsEnabled;
      },
    },
  };
});

// Sonner replays toasts still on screen to the next test's Toaster; start every test clean.
afterEach(() => {
  build.functionsEnabled = false;
  toast.dismiss();
  vi.restoreAllMocks();
});

function renderResources(persona: DemoPersonaId, route = '/resources', lang: 'en' | 'bg' = 'en') {
  return renderWithProviders(<ResourcesPage />, { route, path: '/resources', persona, lang });
}

/** Titles of every resource card on screen (each card title is an h3). */
async function titles(): Promise<string[]> {
  await screen.findAllByRole('heading', { level: 3 });
  return screen.getAllByRole('heading', { level: 3 }).map((heading) => heading.textContent ?? '');
}

const LEADERSHIP_ONLY = [
  'Meeting minutes template for Secretaries',
  'Youth protection policy for advisors',
  'Advisor training — module 1 (video)',
];

describe('ResourcesPage visibility', () => {
  it('shows a member national and chapter resources, rituals last, and no leadership-only files', async () => {
    renderResources('active_member');
    const all = await titles();
    expect(all).toContain('Sveta Sofia welcome pack');
    expect(all).toContain('Printable attendance sheet');
    expect(all).toContain('Sveta Sofia term calendar');
    expect(all).toContain('The seven precepts — study card');
    for (const hidden of [...LEADERSHIP_ONLY, 'Officer handbook (previous edition)']) {
      expect(all).not.toContain(hidden);
    }
    const headings = screen.getAllByRole('heading', { level: 2 }).map((h) => h.textContent);
    expect(headings.at(-1)).toBe('Rituals');
    expect(all.at(-1)).toBe('Initiatory Degree — ritual (placeholder)');
    expect(screen.getByText('Restricted')).toBeInTheDocument();
    expect(screen.getByText(/watermarked with the name/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'New resource' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /^Edit / })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /^Archive / })).not.toBeInTheDocument();
    expect(screen.queryByRole('switch', { name: 'Show archived' })).not.toBeInTheDocument();
    expect(screen.queryByText('Needs review')).not.toBeInTheDocument();
  });

  it('shows no avatar, email or username for the uploader', async () => {
    const { container } = renderResources('active_member');
    await titles();
    expect(container.querySelector('img')).toBeNull();
    expect(container.querySelector('a[href^="mailto:"]')).toBeNull();
    expect(screen.queryByText(/@/)).not.toBeInTheDocument();
    expect(screen.getAllByText(/^Added by /).length).toBeGreaterThan(0);
  });

  it('gives a parent the same read-only view, including rituals', async () => {
    renderResources('parent');
    const all = await titles();
    expect(all).toContain('Initiatory Degree — ritual (placeholder)');
    expect(all).not.toContain(LEADERSHIP_ONLY[0]);
    expect(screen.queryByRole('button', { name: 'New resource' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /^Edit / })).not.toBeInTheDocument();
  });

  it('shows the Secretary the leadership files, and the treasurer does not see them', async () => {
    const officer = renderResources('chapter_secretary');
    const all = await titles();
    for (const title of LEADERSHIP_ONLY) expect(all).toContain(title);
    officer.unmount();

    renderResources('chapter_treasurer');
    const treasurer = await titles();
    for (const title of LEADERSHIP_ONLY) expect(treasurer).not.toContain(title);
    expect(screen.queryByRole('button', { name: 'New resource' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /^Edit / })).not.toBeInTheDocument();
  });

  it('gives the Secretary manage buttons on chapter resources only', async () => {
    renderResources('chapter_secretary');
    await titles();
    expect(screen.getByRole('button', { name: 'Edit Sveta Sofia welcome pack' })).toBeEnabled();
    expect(screen.getByRole('button', { name: 'Archive Sveta Sofia welcome pack' })).toBeEnabled();
    expect(
      screen.queryByRole('button', { name: 'Edit New member welcome guide' }),
    ).not.toBeInTheDocument();
    expect(screen.queryByRole('switch', { name: 'Show archived' })).toBeInTheDocument();
    // "Needs review" is for managers of that resource only: the chapter sheet, not the national handbook.
    expect(screen.getAllByText('Needs review')).toHaveLength(1);
  });

  it('gives the coordinator no Edit on a chapter resource', async () => {
    renderResources('national_coordinator');
    await titles();
    expect(
      screen.queryByRole('button', { name: 'Edit Sveta Sofia welcome pack' }),
    ).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Edit New member welcome guide' })).toBeEnabled();
  });

  it('lets the admin reveal archived resources and restore them', async () => {
    const { user } = renderResources('sysadmin');
    await titles();
    expect(screen.getAllByText('Needs review')).toHaveLength(2);
    expect(screen.queryByText('Officer handbook (previous edition)')).not.toBeInTheDocument();
    await user.click(screen.getByRole('switch', { name: 'Show archived' }));
    expect(await screen.findByText('Officer handbook (previous edition)')).toBeInTheDocument();
    expect(screen.getByText('Archived')).toBeInTheDocument();
    expect(screen.getByText('212 downloads')).toBeInTheDocument();
    expect(
      screen.getByRole('button', { name: 'Edit Officer handbook (previous edition)' }),
    ).toBeDisabled();
    await user.click(
      screen.getByRole('button', { name: 'Restore Officer handbook (previous edition)' }),
    );
    await user.click(
      within(await screen.findByRole('alertdialog')).getByRole('button', { name: 'Restore' }),
    );
    expect(await screen.findByText('Resource restored.')).toBeInTheDocument();
    expect(db.require('resources', 'res-officer-handbook-2024').status).toBe('active');
  });
});

describe('ResourcesPage filters', () => {
  it('filters by category', async () => {
    renderResources('active_member', '/resources?category=forms');
    await waitFor(async () =>
      expect(await titles()).toEqual([
        'Printable attendance sheet',
        'Membership application form',
        'Expense reimbursement form',
      ]),
    );
  });

  it('language bg includes bilingual files', async () => {
    renderResources('active_member', '/resources?language=bg');
    const all = await titles();
    expect(all).toContain('Initiatory Degree — ritual (placeholder)');
    // The Bulgarian-only ritual and the bilingual guide are both in.
    expect(all).toContain('New member welcome guide');
  });

  it('scope chapter shows only chapter resources', async () => {
    renderResources('active_member', '/resources?scope=chapter');
    await waitFor(async () =>
      expect((await titles()).sort()).toEqual([
        'Printable attendance sheet',
        'Sveta Sofia term calendar',
        'Sveta Sofia welcome pack',
      ]),
    );
  });

  it('finds Cyrillic text in any letter case', async () => {
    const lower = renderResources('active_member', '/resources?q=принципа');
    await waitFor(async () => expect(await titles()).toContain('The seven precepts — study card'));
    lower.unmount();
    renderResources('active_member', '/resources?q=ПРИНЦИПА');
    await waitFor(async () => expect(await titles()).toContain('The seven precepts — study card'));
  });

  it('finds title, description and file name across languages (exact ids)', async () => {
    renderResources('active_member', '/resources?q=Welcome');
    await waitFor(async () =>
      expect((await titles()).sort()).toEqual([
        'New member welcome guide',
        'Sveta Sofia welcome pack',
      ]),
    );
  });

  it('pre-fills the search box from ?q= and announces the result count', async () => {
    renderResources('active_member', '/resources?q=welcome');
    expect(await screen.findByRole('searchbox', { name: 'Search resources' })).toHaveValue(
      'welcome',
    );
    await waitFor(() => expect(screen.getByRole('status')).toHaveTextContent('2 resources'));
  });

  it('shows the filtered empty state for a title the reader cannot see, and clears it', async () => {
    const { user } = renderResources('active_member', '/resources?q=Youth protection policy');
    expect(await screen.findByText('No results')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Clear filters' }));
    expect(await titles()).toContain('Sveta Sofia welcome pack');
  });

  it('updates the search live', async () => {
    const { user } = renderResources('active_member');
    await titles();
    await user.type(screen.getByRole('searchbox', { name: 'Search resources' }), 'logo{Enter}');
    await waitFor(async () => {
      const all = await titles();
      expect(all).toContain('Logo pack');
      expect(all).not.toContain('Sveta Sofia welcome pack');
    });
  });
});

describe('ResourcesPage download', () => {
  it('simulates a download with a toast, no fetch, and a bigger count', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch');
    const { user } = renderResources('active_member', '/resources?q=logo');
    const before = db.require('resources', 'res-logo-pack').downloadCount;
    expect(await screen.findByText(`${before} downloads`)).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: /^Download Logo pack, .*\.zip, / }));
    expect(await screen.findByText('Demo download: nothing was transferred.')).toBeInTheDocument();
    expect(await screen.findByText(`${before + 1} downloads`)).toBeInTheDocument();
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('says downloads are not connected yet, and leaves the count alone', async () => {
    vi.spyOn(repositories.resources, 'download').mockRejectedValue(
      new ApiUnavailableError('resource-download'),
    );
    const { user } = renderResources('active_member', '/resources?q=logo');
    const before = db.require('resources', 'res-logo-pack').downloadCount;
    await user.click(await screen.findByRole('button', { name: /^Download Logo pack, / }));
    expect(
      await screen.findByText("This isn't connected yet. It will work once the service is set up."),
    ).toBeInTheDocument();
    expect(db.require('resources', 'res-logo-pack').downloadCount).toBe(before);
  });

  it('starts a browser download from the signed URL of a real ticket', async () => {
    vi.spyOn(repositories.resources, 'download').mockResolvedValue({
      resourceId: 'res-logo-pack',
      fileName: 'logo-pack.zip',
      fileSize: 1024,
      simulated: false,
      url: 'https://files.example/logo-pack.zip',
      requestedAt: '2026-12-21T10:00:00.000Z',
      watermarkedFor: null,
    });
    const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
    const { user } = renderResources('active_member', '/resources?q=logo');
    await user.click(await screen.findByRole('button', { name: /^Download Logo pack, / }));
    expect(await screen.findByText('Download started.')).toBeInTheDocument();
    expect(click).toHaveBeenCalledTimes(1);
    expect(click.mock.contexts[0]).toMatchObject({ download: 'logo-pack.zip' });
  });

  it('shows who a ritual is watermarked for', async () => {
    const { user } = renderResources('active_member', '/resources?category=rituals');
    await user.click(await screen.findByRole('button', { name: /^Download Initiatory Degree/ }));
    expect(
      await screen.findByText('Watermarked for Martin Georgiev (demo). Nothing was transferred.'),
    ).toBeInTheDocument();
  });
});

describe('ResourcesPage reader', () => {
  it('offers Read on PDFs only, and opens the document in a dialog that closes again', async () => {
    const { user } = renderResources('active_member');
    expect(
      await screen.findByRole('button', { name: /^Read New member welcome guide/ }),
    ).toBeInTheDocument();
    // The logo pack is a zip: Download only.
    expect(screen.getByRole('button', { name: /^Download Logo pack, / })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /^Read Logo pack/ })).not.toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: /^Read New member welcome guide/ }));
    const dialog = await screen.findByRole('dialog', { name: /^Reading New member welcome guide/ });
    expect(await within(dialog).findByRole('img', { name: /^Page 1 of 2/ })).toBeInTheDocument();
    await user.click(within(dialog).getByRole('button', { name: 'Next page' }));
    expect(await within(dialog).findByRole('img', { name: /^Page 2 of 2/ })).toBeInTheDocument();
    await user.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
  });

  it('reading a ritual counts and audits like a download (same repository path)', async () => {
    const before = db.require('resources', 'res-ritual-initiatory').downloadCount;
    const { user } = renderResources('active_member', '/resources?category=rituals');
    await user.click(await screen.findByRole('button', { name: /^Read Initiatory Degree/ }));
    await screen.findByRole('dialog');
    await waitFor(() =>
      expect(db.require('resources', 'res-ritual-initiatory').downloadCount).toBe(before + 1),
    );
  });
});

describe('ResourcesPage managing', () => {
  it('offers the Secretary only their chapter in the form', async () => {
    const { user } = renderResources('chapter_secretary');
    await user.click(await screen.findByRole('button', { name: 'New resource' }));
    await user.click(await screen.findByRole('combobox', { name: /^Chapter/ }));
    const options = within(await screen.findByRole('listbox')).getAllByRole('option');
    expect(options.map((o) => o.textContent)).toEqual(['Sveta Sofia Chapter']);
  });

  it('offers Rituals only to national uploaders', async () => {
    const secretary = renderResources('chapter_secretary');
    await secretary.user.click(await screen.findByRole('button', { name: 'New resource' }));
    await secretary.user.click(await screen.findByRole('combobox', { name: /^Category/ }));
    const own = within(await screen.findByRole('listbox')).getAllByRole('option');
    expect(own.map((o) => o.textContent)).not.toContain('Rituals');
    secretary.unmount();
    const admin = renderResources('sysadmin');
    await admin.user.click(await screen.findByRole('button', { name: 'New resource' }));
    await admin.user.click(await screen.findByRole('combobox', { name: /^Category/ }));
    const all = within(await screen.findByRole('listbox')).getAllByRole('option');
    expect(all.map((o) => o.textContent)).toContain('Rituals');
  });

  it('offers the coordinator National only', async () => {
    const { user } = renderResources('national_coordinator');
    await user.click(await screen.findByRole('button', { name: 'New resource' }));
    await user.click(await screen.findByRole('combobox', { name: /^Chapter/ }));
    const options = within(await screen.findByRole('listbox')).getAllByRole('option');
    expect(options.map((o) => o.textContent)).toEqual(['National']);
  });

  it('offers the admin National and every chapter', async () => {
    const { user } = renderResources('sysadmin');
    await user.click(await screen.findByRole('button', { name: 'New resource' }));
    await user.click(await screen.findByRole('combobox', { name: /^Chapter/ }));
    const options = within(await screen.findByRole('listbox')).getAllByRole('option');
    expect(options.length).toBeGreaterThan(2);
    expect(options[0]).toHaveTextContent('National');
    expect(options.map((o) => o.textContent)).toContain('Sveta Sofia Chapter');
  });

  it('validates the form, then adds the resource', async () => {
    const { user } = renderResources('chapter_secretary');
    await titles();
    await user.click(screen.getByRole('button', { name: 'New resource' }));
    const dialog = await screen.findByRole('dialog');
    await user.clear(within(dialog).getByRole('textbox', { name: /^Version/ }));
    await user.type(within(dialog).getByRole('textbox', { name: /^Version/ }), '1.x');
    await user.click(within(dialog).getByRole('button', { name: 'Add resource' }));
    expect(await within(dialog).findByText('Use a version like 1.0 or 2.1.3.')).toBeInTheDocument();
    expect(within(dialog).getByText('Choose a file.')).toBeInTheDocument();

    // The title check runs once the other fields are valid.
    await user.clear(within(dialog).getByRole('textbox', { name: /^Version/ }));
    await user.type(within(dialog).getByRole('textbox', { name: /^Version/ }), '1.0');
    const early = dialog.querySelector('input[type="file"]') as HTMLInputElement;
    await user.upload(early, new File(['hello'], 'autumn-rota.xlsx'));
    await user.click(within(dialog).getByRole('button', { name: 'Add resource' }));
    expect(
      await within(dialog).findByText('Add a title in at least one language.'),
    ).toBeInTheDocument();

    const [english, bulgarian] = within(dialog).getAllByRole('textbox', { name: /^Title/ });
    await user.type(english!, 'Autumn rota');
    await user.type(bulgarian!, 'Есенен график');
    await user.clear(within(dialog).getByRole('textbox', { name: /^Version/ }));
    await user.type(within(dialog).getByRole('textbox', { name: /^Version/ }), '1.0');
    const picker = dialog.querySelector('input[type="file"]') as HTMLInputElement;
    await user.upload(picker, new File(['x'], 'setup.exe'));
    expect(await within(dialog).findByText(/This file type is not accepted/)).toBeInTheDocument();
    await user.upload(picker, new File(['hello'], 'autumn-rota.xlsx'));
    expect(within(dialog).getByText(/Selected file: autumn-rota\.xlsx/)).toBeInTheDocument();
    await user.click(within(dialog).getByRole('button', { name: 'Add resource' }));
    expect(await screen.findByText('Resource added.')).toBeInTheDocument();
    expect(await screen.findByText('Autumn rota')).toBeInTheDocument();
    const stored = db.list('resources').find((r) => r.translations.en?.title === 'Autumn rota');
    expect(stored).toMatchObject({ chapterId: 'ch-1', fileName: 'autumn-rota.xlsx', fileSize: 5 });
  });

  it('moves focus to the file input after a server refusal, and clears it when a new file is picked', async () => {
    vi.spyOn(repositories.resources, 'create').mockRejectedValue(
      new ValidationError({ file: 'resources.errors.unknownExtension' }),
    );
    const { user } = renderResources('chapter_secretary');
    await titles();
    await user.click(screen.getByRole('button', { name: 'New resource' }));
    const dialog = await screen.findByRole('dialog');
    const [english, bulgarian] = within(dialog).getAllByRole('textbox', { name: /^Title/ });
    await user.type(english!, 'Autumn rota');
    await user.type(bulgarian!, 'Есенен график');
    const picker = dialog.querySelector('input[type="file"]') as HTMLInputElement;
    await user.upload(picker, new File(['hello'], 'autumn-rota.xlsx'));
    await user.click(within(dialog).getByRole('button', { name: 'Add resource' }));
    const alert = await within(dialog).findByRole('alert');
    expect(alert).toHaveTextContent(/not accepted/);
    expect(picker).toHaveFocus();
    expect(picker).toHaveAttribute('aria-invalid', 'true');

    // A replacement file removes the old refusal straight away (WCAG 3.3.1).
    await user.upload(picker, new File(['hello'], 'autumn-rota.pdf'));
    await waitFor(() => expect(within(dialog).queryByRole('alert')).not.toBeInTheDocument());
    expect(picker).not.toHaveAttribute('aria-invalid');
  });

  it('keeps the earlier file when a second pick is refused, and sends that one', async () => {
    const create = vi.spyOn(repositories.resources, 'create');
    const { user } = renderResources('chapter_secretary');
    await titles();
    await user.click(screen.getByRole('button', { name: 'New resource' }));
    const dialog = await screen.findByRole('dialog');
    const [english, bulgarian] = within(dialog).getAllByRole('textbox', { name: /^Title/ });
    await user.type(english!, 'Autumn rota');
    await user.type(bulgarian!, 'Есенен график');
    const picker = dialog.querySelector('input[type="file"]') as HTMLInputElement;
    const good = new File(['hello'], 'autumn-rota.xlsx');
    await user.upload(picker, good);
    await user.upload(picker, new File(['x'], 'setup.exe'));
    expect(await within(dialog).findByText(/This file type is not accepted/)).toBeInTheDocument();
    expect(within(dialog).getByText(/Selected file: autumn-rota\.xlsx/)).toBeInTheDocument();
    await user.click(within(dialog).getByRole('button', { name: 'Add resource' }));
    expect(await screen.findByText('Resource added.')).toBeInTheDocument();
    expect(create.mock.calls[0]?.[1]).toBe(good);
  });

  it('edits a resource and clears its "Needs review" badge for the admin', async () => {
    const { user } = renderResources('sysadmin');
    await titles();
    await user.click(screen.getByRole('button', { name: 'Edit Printable attendance sheet' }));
    const dialog = await screen.findByRole('dialog');
    const version = within(dialog).getByRole('textbox', { name: /^Version/ });
    await user.clear(version);
    await user.type(version, '3.0');
    const english = within(dialog).getAllByRole('textbox', { name: /^Title/ })[0]!;
    await user.type(english, ' (updated)');
    await user.click(within(dialog).getByRole('button', { name: 'Save' }));
    expect(await screen.findByText('Resource saved.')).toBeInTheDocument();
    expect(db.require('resources', 'res-ch1-attendance-sheet').version).toBe('3.0');
    await waitFor(() => expect(screen.getAllByText('Needs review')).toHaveLength(1));
  });

  it('archives through a confirmation', async () => {
    const { user } = renderResources('chapter_secretary');
    await titles();
    await user.click(screen.getByRole('button', { name: 'Archive Sveta Sofia term calendar' }));
    const confirm = await screen.findByRole('alertdialog', { name: 'Archive this resource?' });
    await user.click(within(confirm).getByRole('button', { name: 'Archive' }));
    expect(await screen.findByText('Resource archived.')).toBeInTheDocument();
    await waitFor(() =>
      expect(screen.queryByText('Sveta Sofia term calendar')).not.toBeInTheDocument(),
    );
  });
});

describe('ResourcesPage language and accessibility', () => {
  it('renders in Bulgarian', async () => {
    renderResources('active_member', '/resources', 'bg');
    expect(await screen.findByRole('heading', { level: 1, name: 'Ресурси' })).toBeInTheDocument();
    expect(await screen.findByText('Ограничен достъп')).toBeInTheDocument();
    expect(screen.getByRole('heading', { level: 2, name: 'Ритуали' })).toBeInTheDocument();
  });

  it('marks text shown in the other language with lang', async () => {
    renderResources('active_member', '/resources?q=welcome');
    const heading = await screen.findByRole('heading', { name: 'New member welcome guide' });
    expect(heading).toHaveAttribute('lang', 'en');
  });

  it.each([
    ['active_member', 'en'],
    ['active_member', 'bg'],
    ['chapter_secretary', 'en'],
    ['chapter_secretary', 'bg'],
  ] as const)('has no axe violations for %s in %s', async (persona, lang) => {
    const { container } = renderResources(persona, '/resources', lang);
    await titles();
    expect(summarizeViolations(await axeViolations(container))).toEqual([]);
  });

  it('has no axe violations in the dark theme or with the form open', async () => {
    const { container, user } = renderWithProviders(<ResourcesPage />, {
      route: '/resources',
      path: '/resources',
      persona: 'chapter_secretary',
      theme: 'dark',
    });
    await titles();
    expect(summarizeViolations(await axeViolations(container))).toEqual([]);
    await user.click(screen.getByRole('button', { name: 'New resource' }));
    await screen.findByRole('dialog');
    expect(summarizeViolations(await axeViolations(await screen.findByRole('dialog')))).toEqual([]);
  });
});

describe('ResourcesPage in a build with the functions', () => {
  it.each([
    ['en', /Every ritual you download carries your name on each page/],
    ['bg', /носи името ти на всяка страница/],
  ] as const)(
    'says every ritual download is marked (%s), with no axe violations',
    async (lang, note) => {
      build.functionsEnabled = true;
      const view = renderResources('active_member', '/resources', lang);
      expect(await screen.findByText(note)).toBeInTheDocument();
      expect(screen.queryByText(/later milestone|по-късен етап/)).not.toBeInTheDocument();
      expect(summarizeViolations(await axeViolations(view.container))).toEqual([]);
    },
  );
});
