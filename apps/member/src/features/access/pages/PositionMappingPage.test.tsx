import { toast } from 'sonner';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { auditEntries } from '@/data/mock/testing';
import { db } from '@/data/store';
import type { DemoPersonaId, Role } from '@/domain';
import {
  axeViolations,
  fireEvent,
  renderWithProviders,
  screen,
  summarizeViolations,
  waitFor,
  within,
} from '@/test';

import PositionMappingPage from './PositionMappingPage';

afterEach(() => {
  toast.dismiss();
  vi.restoreAllMocks();
});

function renderPage(
  route = '/admin/mappings',
  lang: 'en' | 'bg' = 'en',
  persona: DemoPersonaId = 'sysadmin',
) {
  return renderWithProviders(<PositionMappingPage />, {
    route,
    path: '/admin/mappings',
    persona,
    lang,
  });
}

/** The data rows of the mappings table (the first table; the header row is skipped). */
async function mappingRows() {
  const tables = await screen.findAllByRole('table');
  return within(tables[0] as HTMLElement)
    .getAllByRole('row')
    .slice(1);
}

async function positionRows() {
  await screen.findAllByRole('table');
  const tables = screen.getAllByRole('table');
  return within(tables[1] as HTMLElement)
    .getAllByRole('row')
    .slice(1);
}

function fill(label: string | RegExp, value: string) {
  fireEvent.change(within(screen.getByRole('dialog')).getByLabelText(label), {
    target: { value },
  });
}

async function chooseOption(
  user: ReturnType<typeof renderWithProviders>['user'],
  field: string,
  option: string,
) {
  const dialog = within(screen.getByRole('dialog'));
  await user.click(dialog.getByRole('combobox', { name: new RegExp(`^${field}`) }));
  await user.click(await screen.findByRole('option', { name: option }));
}

const seeded = () => db.list('positionMappings').length;

describe('PositionMappingPage table', () => {
  it('lists the seeded mappings, the inactive legacy one and announces the count', async () => {
    renderPage();
    const rows = await mappingRows();
    expect(rows).toHaveLength(seeded());
    const legacy = rows.find((r) => within(r).queryByText('CH_SENTINEL'));
    expect(legacy).toBeDefined();
    expect(within(legacy as HTMLElement).getByText('Inactive')).toBeInTheDocument();
    expect(screen.getByText(`${seeded()} mappings`)).toHaveAttribute('role', 'status');
    expect(screen.getByRole('button', { name: 'New mapping' })).toBeEnabled();
  });

  it('filters by search, role and active state and updates the result count', async () => {
    const { user } = renderPage();
    await mappingRows();
    await user.type(screen.getByRole('searchbox', { name: 'Search mappings' }), 'chaplain');
    await waitFor(async () => expect(await mappingRows()).toHaveLength(1));
    expect(screen.getByText('1 mapping')).toBeInTheDocument();
    await user.clear(screen.getByRole('searchbox', { name: 'Search mappings' }));
    await user.type(screen.getByRole('searchbox', { name: 'Search mappings' }), 'nothing-here');
    expect(await screen.findByText('No results')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Clear filters' }));
    await waitFor(async () => expect(await mappingRows()).toHaveLength(seeded()));
    await user.click(screen.getByRole('checkbox', { name: 'Show active mappings only' }));
    await waitFor(async () => expect(await mappingRows()).toHaveLength(seeded() - 1));
  });

  it('lists the held unmapped positions with a Create mapping button', async () => {
    renderPage();
    await mappingRows();
    const rows = await positionRows();
    for (const code of ['CH_SENIOR_DEACON', 'NAT_INSPECTOR']) {
      const row = rows.find((r) => within(r).queryByText(code));
      expect(within(row as HTMLElement).getByText('Unmapped')).toBeInTheDocument();
      expect(
        within(row as HTMLElement).getByRole('button', { name: `Create a mapping for ${code}` }),
      ).toBeInTheDocument();
    }
    expect(screen.queryByText('CH_JUNIOR_STEWARD')).not.toBeInTheDocument();
  });
});

describe('PositionMappingPage create, edit, delete and re-apply', () => {
  it('creates NAT_INSPECTOR from the unmapped panel and the panel updates', async () => {
    const { user } = renderPage();
    await mappingRows();
    await user.click(
      await screen.findByRole('button', { name: 'Create a mapping for NAT_INSPECTOR' }),
    );
    const dialog = await screen.findByRole('dialog', { name: 'New mapping' });
    expect(within(dialog).getByLabelText(/^Position code/)).toHaveValue('NAT_INSPECTOR');
    await waitFor(() =>
      expect(within(dialog).getByLabelText(/^Position title in English/)).toHaveValue(
        'National Inspector',
      ),
    );
    await chooseOption(user, 'Role', 'National Coordinator');
    expect(within(dialog).getByRole('combobox', { name: /^Scope level/ })).toHaveTextContent(
      'National',
    );
    expect(await within(dialog).findByText(/1 active person in the registry/)).toBeInTheDocument();
    await user.click(within(dialog).getByRole('button', { name: 'Create' }));
    expect(await screen.findByText('Mapping created')).toBeInTheDocument();
    expect(db.get('positionMappings', 'map-nat-inspector')?.role).toBe('nat_coord');
    expect(auditEntries('mapping.created', 'map-nat-inspector')).toHaveLength(1);
    await waitFor(async () => {
      const rows = await positionRows();
      const row = rows.find((r) => within(r).queryByText('NAT_INSPECTOR'));
      expect(within(row as HTMLElement).queryByText('Unmapped')).not.toBeInTheDocument();
    });
    // Saving did not change anyone's role.
    expect(
      db.find('roleAssignments', (a) => a.userId === 'u-b04' && a.source === 'mapping'),
    ).toHaveLength(0);
  });

  it('shows the duplicate error on the priority field', async () => {
    const { user } = renderPage('/admin/mappings?mapping=new');
    const dialog = await screen.findByRole('dialog', { name: 'New mapping' });
    fill(/^Position code/, 'ch_secretary');
    fill(/^Position title in English/, 'Chapter Secretary');
    fill(/^Position title in Bulgarian/, 'Секретар на обителта');
    await chooseOption(user, 'Role', 'Chapter Secretary');
    fill(/^Priority/, '100');
    await user.click(within(dialog).getByRole('button', { name: 'Create' }));
    const priority = await within(dialog).findByLabelText(/^Priority/);
    await waitFor(() => expect(priority).toHaveAttribute('aria-invalid', 'true'));
    expect(
      within(dialog).getByText(
        'An active mapping with this position code and priority already exists.',
      ),
    ).toBeInTheDocument();
  });

  it('shows the code format error', async () => {
    const { user } = renderPage('/admin/mappings?mapping=new');
    const dialog = await screen.findByRole('dialog', { name: 'New mapping' });
    fill(/^Position code/, '1 bad');
    fill(/^Position title in English/, 'X');
    fill(/^Position title in Bulgarian/, 'Х');
    await user.click(within(dialog).getByRole('button', { name: 'Create' }));
    await waitFor(() =>
      expect(within(dialog).getByLabelText(/^Position code/)).toHaveAttribute(
        'aria-invalid',
        'true',
      ),
    );
    expect(db.list('positionMappings')).toHaveLength(seeded());
  });

  it('uppercases the code as typed, never offers sysadmin and follows the role for the scope', async () => {
    const { user } = renderPage('/admin/mappings?mapping=new');
    const dialog = await screen.findByRole('dialog', { name: 'New mapping' });
    fill(/^Position code/, 'ch_x');
    expect(within(dialog).getByLabelText(/^Position code/)).toHaveValue('CH_X');

    await user.click(within(dialog).getByRole('combobox', { name: /^Role/ }));
    const roleOptions = (await screen.findAllByRole('option')).map((o) => o.textContent);
    expect(roleOptions).toContain('No role (ritual or ceremonial office)');
    expect(roleOptions).not.toContain('System Administrator');
    await user.keyboard('{Escape}');

    // "No role" offers the four non-self levels.
    await user.click(within(dialog).getByRole('combobox', { name: /^Scope level/ }));
    expect((await screen.findAllByRole('option')).map((o) => o.textContent)).toHaveLength(4);
    await user.keyboard('{Escape}');

    await chooseOption(user, 'Role', 'Advisor');
    await user.click(within(dialog).getByRole('combobox', { name: /^Scope level/ }));
    expect((await screen.findAllByRole('option')).map((o) => o.textContent)).toEqual(['National']);
  });

  it('offers to deactivate a mapping that is in use', async () => {
    const { user } = renderPage();
    await mappingRows();
    await user.click(screen.getByRole('button', { name: 'Delete the mapping for CH_SECRETARY' }));
    await user.click(
      within(await screen.findByRole('alertdialog')).getByRole('button', { name: 'Delete' }),
    );
    const inUse = await screen.findByRole('alertdialog', {
      name: 'The mapping for CH_SECRETARY is in use',
    });
    expect(within(inUse).getByText(/used by role terms and cannot be deleted/)).toBeInTheDocument();
    await user.click(within(inUse).getByRole('button', { name: 'Deactivate instead' }));
    expect(await screen.findByText('Mapping deactivated')).toBeInTheDocument();
    expect(db.get('positionMappings', 'map-ch-secretary')?.active).toBe(false);
  });

  it('deletes a mapping that nobody uses', async () => {
    const { user } = renderPage();
    await mappingRows();
    await user.click(screen.getByRole('button', { name: 'Delete the mapping for CH_CHAPLAIN' }));
    await user.click(
      within(await screen.findByRole('alertdialog')).getByRole('button', { name: 'Delete' }),
    );
    expect(await screen.findByText('Mapping deleted')).toBeInTheDocument();
    expect(db.get('positionMappings', 'map-ch-chaplain')).toBeUndefined();
  });

  it('re-applies the mappings and reports the number changed', async () => {
    const { user } = renderPage('/admin/mappings');
    await mappingRows();
    // A mapping for the inspector that nobody has applied yet.
    await user.click(
      await screen.findByRole('button', { name: 'Create a mapping for NAT_INSPECTOR' }),
    );
    await screen.findByRole('dialog', { name: 'New mapping' });
    await chooseOption(user, 'Role', 'National Coordinator');
    await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Create' }));
    await screen.findByText('Mapping created');
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    await user.click(screen.getByRole('button', { name: 'Re-apply mappings' }));
    const confirm = await screen.findByRole('alertdialog', { name: 'Re-apply the mappings?' });
    await user.click(within(confirm).getByRole('button', { name: 'Re-apply mappings' }));
    expect(await screen.findByText('1 role changed')).toBeInTheDocument();
    expect(
      db.find('roleAssignments', (a) => a.userId === 'u-b04' && a.role === ('nat_coord' as Role)),
    ).toHaveLength(1);
  });

  it('disables Re-apply with an explanation without the permissions', async () => {
    renderWithProviders(<PositionMappingPage />, {
      route: '/admin/mappings',
      path: '/admin/mappings',
      grants: { roles: [{ role: 'nat_coord', scope: { level: 'national' } }] },
    });
    await mappingRows();
    const button = screen.getByRole('button', { name: 'Re-apply mappings' });
    expect(button).toBeDisabled();
    expect(button).toHaveAccessibleDescription(/needs permission to manage mappings/);
    expect(screen.queryByRole('button', { name: 'New mapping' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /^Edit the mapping/ })).not.toBeInTheDocument();
  });

  it('links to the registry import when unmapped positions wait', async () => {
    renderPage();
    await mappingRows();
    const link = await screen.findByRole('link', { name: 'Open the registry import' });
    expect(link).toHaveAttribute('href', '/admin/sync');
    expect(link.closest('[role="status"]')).toHaveTextContent(/unmapped positions? wait/);
  });
});

describe('PositionMappingPage languages and accessibility', () => {
  it('renders in Bulgarian', async () => {
    renderPage('/admin/mappings', 'bg');
    await mappingRows();
    expect(screen.getByRole('button', { name: 'Ново съответствие' })).toBeInTheDocument();
    expect(screen.getByRole('searchbox', { name: 'Търсене в съответствията' })).toBeInTheDocument();
  });

  it('shows the error state with a retry', async () => {
    const { repositories } = await import('@/data/registry');
    vi.spyOn(repositories.roles, 'listMappings').mockRejectedValueOnce(new Error('boom'));
    const { user } = renderPage();
    const retry = await screen.findByRole('button', { name: 'Try again' });
    await user.click(retry);
    expect((await mappingRows()).length).toBe(seeded());
  });

  it.each(['en', 'bg'] as const)('has no axe violations on the page (%s)', async (lang) => {
    const { container } = renderPage('/admin/mappings', lang);
    await mappingRows();
    expect(summarizeViolations(await axeViolations(container))).toEqual([]);
  });

  it.each(['en', 'bg'] as const)('has no axe violations with the form open (%s)', async (lang) => {
    renderPage('/admin/mappings?mapping=map-ch-secretary', lang);
    const dialog = await screen.findByRole('dialog');
    await within(dialog).findByLabelText(/CH_SECRETARY|Position code|Код на длъжност/);
    expect(summarizeViolations(await axeViolations(dialog))).toEqual([]);
  });
});
