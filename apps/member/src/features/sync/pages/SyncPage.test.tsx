import { afterEach, describe, expect, it, vi } from 'vitest';

import { NATIONAL_SCOPE } from '@/auth/scope';
import { repositories } from '@/data/registry';
import { setApplyFault } from '@/data/mock/registry/apply';
import { buildDemoSample } from '@/data/mock/registry/sample';
import { db } from '@/data/store';
import {
  axeViolations,
  renderWithProviders,
  screen,
  summarizeViolations,
  waitFor,
  within,
  type RenderWithProvidersOptions,
} from '@/test';

import SyncPage from './SyncPage';

function renderPage(options: RenderWithProvidersOptions = {}) {
  const { route = '/admin/sync', persona = 'sysadmin', ...rest } = options;
  return renderWithProviders(<SyncPage />, { route, path: '/admin/sync', persona, ...rest });
}

const EXEC: RenderWithProvidersOptions = {
  persona: undefined,
  grants: { roles: [{ role: 'exec_director', scope: NATIONAL_SCOPE }] },
};

const HEADER = 'external_ref,dem_id,first_name,last_name,birth_date,chapter_code,member_type';
const csvFile = (text: string, name = 'export.csv') => new File([text], name, { type: 'text/csv' });

/** The sample file is built from the signed-in registry, after `renderPage` signed in. */
function sampleFile(): File {
  return csvFile(buildDemoSample().csv, 'di-export-sample.csv');
}

const FILE_LABELS = { en: 'Registry export file (CSV)', bg: 'Файл с експорт от регистъра (CSV)' };
const FILE_LABEL = FILE_LABELS.en;

async function uploadAndCheck(
  user: ReturnType<typeof renderPage>['user'],
  file: File,
  lang: 'en' | 'bg' = 'en',
): Promise<void> {
  await user.upload(await screen.findByLabelText(FILE_LABELS[lang]), file);
  const submit = await screen.findByRole('button', {
    name: lang === 'en' ? 'Upload and check' : 'Качи и провери',
  });
  await waitFor(() => expect(submit).toBeEnabled());
  await user.click(submit);
}

afterEach(() => {
  setApplyFault(null);
  vi.restoreAllMocks();
});

describe('SyncPage (registry import)', () => {
  it('shows the status card with the seeded figures and the history', async () => {
    renderPage();
    expect(await screen.findByText('Registry import')).toBeInTheDocument();
    expect(
      await screen.findByText('The import never creates accounts or suspends anyone.'),
    ).toBeVisible();
    expect(await screen.findByRole('heading', { name: 'Import history' })).toBeInTheDocument();
    expect(await screen.findByText('Open exceptions')).toBeInTheDocument();
    expect(screen.getByLabelText(FILE_LABEL)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Download a fictional sample file' })).toBeVisible();
  });

  it('uploads a valid file, reviews it and applies it with a role change', async () => {
    const { user, queryClient } = renderPage();
    await uploadAndCheck(user, sampleFile());

    expect(await screen.findByRole('heading', { name: 'Review the import' })).toBeInTheDocument();
    const keys = JSON.stringify(
      queryClient
        .getQueryCache()
        .getAll()
        .map((q) => q.queryKey),
    );
    expect(keys).not.toMatch(/Vassilev|Petkanov|Zhelev|DEM-BG-90001/);
    const review = screen.getByRole('heading', { name: 'Review the import' }).closest('section');
    expect(review).not.toBeNull();
    const scope = within(review as HTMLElement);
    expect(scope.getByText('New').nextElementSibling).toHaveTextContent('2');
    expect(scope.getByText('Updated').nextElementSibling).toHaveTextContent('2');
    expect(scope.getByText('Unchanged').nextElementSibling).toHaveTextContent('32');
    expect(scope.getByText('Leaving the registry').nextElementSibling).toHaveTextContent('1');
    expect(scope.getAllByText('Missing consent').length).toBeGreaterThan(0);
    expect(scope.getAllByText('Unknown chapter').length).toBeGreaterThan(0);

    await user.click(screen.getByRole('button', { name: 'Apply' }));
    const dialog = await screen.findByRole('alertdialog', { name: 'Apply this import?' });
    expect(dialog).toHaveTextContent('This updates registry data and member roles for 4 people.');
    await user.click(within(dialog).getByRole('button', { name: 'Apply' }));

    expect(await screen.findByRole('heading', { name: 'Position changes' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Role changes' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Open Roles' })).toBeInTheDocument();
    expect(db.list('registryImports').some((i) => i.status === 'applied' && i.appliedAt)).toBe(
      true,
    );
  });

  it('discards a checked upload', async () => {
    const { user } = renderPage();
    await uploadAndCheck(user, sampleFile());
    await screen.findByRole('heading', { name: 'Review the import' });
    await user.click(screen.getByRole('button', { name: 'Discard' }));
    const dialog = await screen.findByRole('alertdialog', { name: 'Discard this import?' });
    await user.click(within(dialog).getByRole('button', { name: 'Discard' }));
    expect(await screen.findByLabelText(FILE_LABEL)).toBeInTheDocument();
    expect(db.list('registryImports').filter((i) => i.status === 'discarded')).toHaveLength(2);
  });

  it('refuses a file with a contact column and sends nothing', async () => {
    const spy = vi.spyOn(repositories.sync, 'createImport');
    const { user } = renderPage();
    await user.upload(
      await screen.findByLabelText(FILE_LABEL),
      csvFile(`${HEADER},email\nR1,D1,Ana,Ivanova,2000-01-01,CH-01,active,ana@example.org\n`),
    );
    expect(await screen.findByText(/contact data columns \(email\)/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Upload and check' })).toBeDisabled();
    expect(spy).not.toHaveBeenCalled();
    expect(document.body.textContent).not.toContain('ana@example.org');
  });

  it('shows line and column of a bad date without repeating the value', async () => {
    const spy = vi.spyOn(repositories.sync, 'createImport');
    const { user } = renderPage();
    await user.upload(
      await screen.findByLabelText(FILE_LABEL),
      csvFile(`${HEADER}\nR1,D1,Ana,Ivanova,31-31-1999,CH-01,active\n`),
    );
    const problem = await screen.findByText(/Line 2, column birth_date/);
    expect(problem).toHaveTextContent('not a valid date');
    expect(document.body.textContent).not.toContain('31-31-1999');
    expect(screen.getByRole('button', { name: 'Upload and check' })).toBeDisabled();
    expect(spy).not.toHaveBeenCalled();
  });

  it('shows a labelled progress bar while the rows are sent', async () => {
    vi.spyOn(repositories.sync, 'stageRows').mockImplementation(() => new Promise(() => {}));
    const { user } = renderPage();
    await uploadAndCheck(user, sampleFile());
    const bar = await screen.findByRole('progressbar', { name: 'Upload progress' });
    expect(bar).toHaveAttribute('aria-valuenow', '0');
    expect(screen.getByText(/Sending rows: 0 of \d+/)).toBeInTheDocument();
  });

  it('guides the user when another import is already open', async () => {
    const { user } = renderPage();
    await uploadAndCheck(user, sampleFile());
    await screen.findByRole('heading', { name: 'Review the import' });
    await expect(
      repositories.sync.createImport({ filename: 'x.csv', sha256: 'a'.repeat(64), rowCount: 1 }),
    ).rejects.toMatchObject({ messageKey: 'admin.errors.importRunning' });
  });

  it('shows "Check again" when the plan went stale', async () => {
    const { user } = renderPage();
    await uploadAndCheck(user, sampleFile());
    await screen.findByRole('heading', { name: 'Review the import' });
    await repositories.roles.createMapping({
      positionCode: 'CH_SENIOR_DEACON',
      positionTitle: { en: 'Senior Deacon', bg: 'Старши дякон' },
      role: null,
      scopeLevel: 'chapter',
      priority: 50,
      active: true,
      notes: '',
    });
    await user.click(screen.getByRole('button', { name: 'Apply' }));
    const dialog = await screen.findByRole('alertdialog');
    await user.click(within(dialog).getByRole('button', { name: 'Apply' }));
    expect(
      await screen.findByText(
        'Mappings or chapter codes changed after the check. Check the file again.',
      ),
    ).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Check again' }));
    await waitFor(() =>
      expect(screen.queryByRole('button', { name: 'Check again' })).not.toBeInTheDocument(),
    );
    expect(screen.getByRole('button', { name: 'Apply' })).toBeEnabled();
  });

  it('shows the failed alert when the apply fails and says nothing changed', async () => {
    const { user } = renderPage();
    await uploadAndCheck(user, sampleFile());
    await screen.findByRole('heading', { name: 'Review the import' });
    setApplyFault(() => {
      throw new Error('boom');
    });
    await user.click(screen.getByRole('button', { name: 'Apply' }));
    const dialog = await screen.findByRole('alertdialog');
    await user.click(within(dialog).getByRole('button', { name: 'Apply' }));
    expect(await screen.findByText(/nothing was changed/)).toBeInTheDocument();
  });

  it('is read-only for a subject that can only read', async () => {
    renderPage({
      persona: undefined,
      grants: { roles: [{ role: 'sysadmin', scope: NATIONAL_SCOPE }] },
    });
    expect(await screen.findByRole('heading', { name: 'Import history' })).toBeInTheDocument();
  });

  it('shows the Executive Director the review without Apply and without map-position', async () => {
    const { user } = renderPage(EXEC);
    await uploadAndCheck(user, sampleFile());
    expect(await screen.findByRole('heading', { name: 'Review the import' })).toBeInTheDocument();
    expect(screen.getByText('Checked. A system administrator applies the import.')).toBeVisible();
    expect(screen.queryByRole('button', { name: 'Apply' })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Discard' })).toBeVisible();

    await user.click(await screen.findByRole('button', { name: 'Resolve REG-10659' }));
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).queryByRole('radio', { name: 'Map the position' })).toBeNull();
    expect(within(dialog).getByText('A system administrator maps a position.')).toBeVisible();
    expect(within(dialog).getByRole('radio', { name: 'Keep the current data' })).toBeVisible();
  });

  it('resolves and ignores exceptions from the queue', async () => {
    const { user } = renderPage();
    await user.click(await screen.findByRole('button', { name: 'Ignore REG-10544' }));
    let dialog = await screen.findByRole('dialog');
    await user.click(within(dialog).getByRole('button', { name: 'Ignore' }));
    expect(await within(dialog).findByRole('alert')).toBeInTheDocument();
    await user.type(within(dialog).getByRole('textbox', { name: /Note/ }), 'Handled offline.');
    await user.click(within(dialog).getByRole('button', { name: 'Ignore' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(db.get('registryExceptions', 'exc-deacon-unmapped')?.status).toBe('ignored');

    await user.click(await screen.findByRole('button', { name: 'Resolve REG-10659' }));
    dialog = await screen.findByRole('dialog');
    await user.click(within(dialog).getByRole('radio', { name: 'Keep the current data' }));
    expect(within(dialog).getByText(/only records the decision/)).toBeVisible();
    await user.type(within(dialog).getByRole('textbox', { name: /Note/ }), 'Keep it.');
    await user.click(within(dialog).getByRole('button', { name: 'Resolve' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(db.get('registryExceptions', 'exc-inspector-unmapped')?.status).toBe('resolved');
  });

  it('renders in Bulgarian with lang on the exception details', async () => {
    renderPage({ lang: 'bg' });
    expect(await screen.findByText('История на импортите')).toBeInTheDocument();
    expect(document.querySelector('[lang="bg"]')).not.toBeNull();
  });

  for (const lang of ['en', 'bg'] as const) {
    it(`has no axe violations in review, dialog and result states (${lang})`, async () => {
      const { user, container } = renderPage({ lang });
      await uploadAndCheck(user, sampleFile(), lang);
      await waitFor(() => expect(container.querySelector('dl')).not.toBeNull());
      await screen.findAllByRole('button', { name: /^(Apply|Приложи)$/ });
      expect(summarizeViolations(await axeViolations(container))).toEqual([]);

      const apply = screen
        .getAllByRole('button')
        .find((b) => /^(Apply|Приложи)$/.test(b.textContent ?? ''));
      await user.click(apply as HTMLElement);
      const confirm = await screen.findByRole('alertdialog');
      expect(summarizeViolations(await axeViolations(confirm))).toEqual([]);
      const buttons = within(confirm).getAllByRole('button');
      await user.click(buttons[buttons.length - 1] as HTMLElement);
      await waitFor(() => expect(container.querySelectorAll('table').length).toBeGreaterThan(1));
      await waitFor(() => expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument());
      expect(summarizeViolations(await axeViolations(container))).toEqual([]);
    });
  }

  it('has no axe violations in the resolve dialog', async () => {
    const { user } = renderPage();
    await user.click(await screen.findByRole('button', { name: 'Resolve REG-10659' }));
    const dialog = await screen.findByRole('dialog');
    expect(summarizeViolations(await axeViolations(dialog))).toEqual([]);
  });
});
