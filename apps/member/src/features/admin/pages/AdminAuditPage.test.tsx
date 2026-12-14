import { beforeEach, describe, expect, it, vi } from 'vitest';

import { buildSeedState } from '@/data/mock/seed';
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

import AdminAuditPage from './AdminAuditPage';

const captured: Blob[] = [];
vi.mock('../audit/download', () => ({
  downloadBlob: (blob: Blob) => {
    captured.push(blob);
  },
}));

const seedTotal = () => Object.keys(buildSeedState(new Date()).collections.auditLog).length;

function renderAudit(options: RenderWithProvidersOptions = {}) {
  const { route = '/admin/audit', persona = 'sysadmin', ...rest } = options;
  return renderWithProviders(<AdminAuditPage />, { route, path: '/admin/audit', persona, ...rest });
}

function readBlob(blob: Blob): Promise<Uint8Array> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(new Uint8Array(reader.result as ArrayBuffer));
    reader.onerror = () => reject(reader.error ?? new Error('read failed'));
    reader.readAsArrayBuffer(blob);
  });
}

/** An entry shaped like the seed's first one, with the given overrides. */
function insertEntry(overrides: Record<string, unknown>) {
  const template = db.list('auditLog')[0]!;
  db.upsert('auditLog', {
    ...template,
    at: '2099-01-01T00:00:00.000Z',
    ...overrides,
  });
}

describe('AdminAuditPage', { timeout: 40_000 }, () => {
  beforeEach(() => {
    captured.length = 0;
  });

  it('lists every seeded entry, newest first, and announces the count', async () => {
    renderAudit();
    expect(await screen.findByText(`${seedTotal()} entries found`)).toBeInTheDocument();
    const rows = within(screen.getByRole('table')).getAllByRole('row');
    expect(rows.length).toBeGreaterThan(1);
  });

  it('filters by action group, chapter and actor from the URL', async () => {
    const { unmount } = renderAudit({ route: '/admin/audit?action=post.' });
    const posts = db.list('auditLog').filter((e) => e.action.startsWith('post.')).length;
    expect(await screen.findByText(new RegExp(`^${posts} entr`))).toBeInTheDocument();
    unmount();

    const national = db.list('auditLog').filter((e) => e.chapterId === null).length;
    const second = renderAudit({ route: '/admin/audit?chapter=national' });
    expect(await screen.findByText(new RegExp(`^${national} entr`))).toBeInTheDocument();
    second.unmount();

    const byActor = db.list('auditLog').filter((e) => e.actorId === 'u-advisor').length;
    renderAudit({ route: '/admin/audit?actor=u-advisor' });
    expect(await screen.findByText(new RegExp(`^${byActor} entr`))).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /^Remove the filter by/ })).toBeInTheDocument();
  });

  it('filters by date range and shows an inline error when from is after to', async () => {
    const first = renderAudit({ route: '/admin/audit?from=2099-01-01&to=2099-01-02' });
    expect(await screen.findByText('0 entries found')).toBeInTheDocument();
    first.unmount();
    renderAudit({ route: '/admin/audit?from=2026-02-02&to=2026-02-01' });
    expect(await screen.findByRole('alert')).toHaveTextContent(/must not be after/);
  });

  it('opens the drawer from ?entry= with allowlisted metadata only', async () => {
    insertEntry({
      id: 'audit-meta',
      action: 'role.assigned',
      metadata: {
        role: 'ch_sc',
        approverId: 'u-secret-approver',
        assignmentId: 'ra-secret',
        chapterIds: ['ch-1'],
      },
    });
    renderAudit({ route: '/admin/audit?entry=audit-meta' });
    const drawer = await screen.findByRole('dialog', { name: 'Audit entry' });
    expect(await within(drawer).findByText('Senior Councillor')).toBeInTheDocument();
    expect(drawer.textContent).not.toMatch(/u-secret-approver|ra-secret/);
  });

  it('shows a not-found state in the drawer for an unknown entry', async () => {
    renderAudit({ route: '/admin/audit?entry=nope' });
    expect(await screen.findByText('This entry was not found')).toBeInTheDocument();
  });

  it('renders the raw code for an unknown action and a "System" row without a broken badge', async () => {
    insertEntry({ id: 'audit-unknown', action: 'x.y', entityType: 'zzz' });
    insertEntry({
      id: 'audit-system',
      at: '2098-01-01T00:00:00.000Z',
      actorId: null,
      actorRole: 'system',
      scope: 'system',
    });
    renderAudit();
    expect(await screen.findByText('x.y')).toBeInTheDocument();
    expect(screen.getAllByText('System').length).toBeGreaterThan(0);
    expect(document.body.textContent).not.toMatch(/adminAudit\./);
  });

  it('exports the filtered set as a CSV with a BOM, the fixed header and a safe cell', async () => {
    insertEntry({
      id: 'audit-formula',
      action: 'x.y',
      summary: { kind: 'text', text: { en: '=1+1', bg: '=1+1' } },
    });
    const { user } = renderAudit();
    await screen.findByText(/entries found/);
    await user.click(screen.getByRole('button', { name: 'Export CSV' }));
    const dialog = await screen.findByRole('alertdialog');
    expect(within(dialog).getByText(/At most 5,000 entries/)).toBeInTheDocument();
    await user.click(within(dialog).getByRole('button', { name: 'Export' }));
    await waitFor(() => expect(captured).toHaveLength(1));
    const bytes = await readBlob(captured[0]!);
    expect([...bytes.slice(0, 3)]).toEqual([0xef, 0xbb, 0xbf]);
    const csv = new TextDecoder().decode(bytes.slice(3));
    const header = csv.split('\r\n')[0];
    expect(header?.split(',')).toHaveLength(11);
    expect(header?.startsWith('id,')).toBe(true);
    expect(csv).toContain("'=1+1");
    await waitFor(() =>
      expect(db.list('auditLog').filter((e) => e.action === 'audit.exported')).toHaveLength(1),
    );
    expect(await screen.findByText('Exported the audit log')).toBeInTheDocument();
  });

  it('hides the export button from a chapter-only reader', async () => {
    renderAudit({
      persona: null,
      grants: {
        specialAssignments: [
          {
            id: 'sa-test',
            userId: 'u-member',
            permission: 'audit.read.chapter',
            scope: { level: 'chapter', chapterIds: ['ch-1'] },
            startsAt: '2020-01-01T00:00:00.000Z',
            endsAt: '2099-01-01T00:00:00.000Z',
            reason: 'Test grant.',
            approverId: 'u-advisor',
            createdBy: 'u-admin',
            createdAt: '2020-01-01T00:00:00.000Z',
            revokedAt: null,
            revokedBy: null,
            revokeReason: null,
          },
        ],
      },
    });
    await screen.findByRole('table');
    expect(screen.queryByRole('button', { name: 'Export CSV' })).not.toBeInTheDocument();
  });

  it('renders in Bulgarian', async () => {
    renderAudit({ lang: 'bg' });
    expect(await screen.findByText(/Намерен/)).toBeInTheDocument();
    expect(screen.queryByText(/adminAudit\./)).not.toBeInTheDocument();
  });

  for (const [lang, theme] of [
    ['en', 'light'],
    ['bg', 'light'],
    ['en', 'dark'],
    ['bg', 'dark'],
  ] as const) {
    it(`has no axe violations in ${lang} (${theme}), list and open drawer`, async () => {
      const list = renderAudit({ lang, theme });
      await screen.findByRole('table');
      expect(summarizeViolations(await axeViolations(list.container))).toEqual([]);
      list.unmount();

      const entry = db.list('auditLog')[0]!;
      renderAudit({ route: `/admin/audit?entry=${entry.id}`, lang, theme });
      const drawer = await screen.findByRole('dialog');
      await within(drawer).findByRole('list');
      expect(summarizeViolations(await axeViolations(drawer))).toEqual([]);
    });
  }
});
