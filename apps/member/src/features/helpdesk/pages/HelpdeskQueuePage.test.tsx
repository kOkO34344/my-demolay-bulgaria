import { describe, expect, it } from 'vitest';

import { auditEntries, notificationsOf } from '@/data/mock/testing';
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

import HelpdeskQueuePage from './HelpdeskQueuePage';

function renderQueue(options: RenderWithProvidersOptions = {}) {
  const { route = '/helpdesk/queue', persona = 'sysadmin', ...rest } = options;
  return renderWithProviders(<HelpdeskQueuePage />, {
    route,
    path: '/helpdesk/queue',
    persona,
    ...rest,
  });
}

const PARENT = /son's profile is not linked/;
const TREASURER = /Event date shown wrongly/;

describe('HelpdeskQueuePage', () => {
  for (const persona of ['sysadmin', 'national_coordinator'] as const) {
    it(`shows ${persona} 2 open and 1 answered, longest-waiting first`, async () => {
      renderQueue({ persona });
      expect(await screen.findByText('2 open, 1 answered')).toBeInTheDocument();
      const buttons = (await screen.findAllByRole('button')).map((b) => b.textContent ?? '');
      const parent = buttons.findIndex((text) => PARENT.test(text));
      const treasurer = buttons.findIndex((text) => TREASURER.test(text));
      expect(parent).toBeGreaterThan(-1);
      expect(parent).toBeLessThan(treasurer);
      // answered and closed tickets are filtered out by the default "Open" status
      expect(screen.queryByRole('button', { name: /Cannot sign in/ })).not.toBeInTheDocument();
      const parentName = db.get('members', 'u-parent')?.displayName.en ?? '';
      expect(screen.getByText(parentName)).toBeInTheDocument();
    });
  }

  it('shows the requester name and chapter, never contact data', async () => {
    renderQueue();
    await screen.findByRole('button', { name: PARENT });
    const table = screen.getByRole('table');
    expect(within(table).getAllByText('Sveta Sofia Chapter').length).toBeGreaterThan(0);
    expect(document.body.textContent).not.toMatch(/@|DEM-BG|\+359/);
  });

  it('replies from the drawer: the ticket is Answered and the requester is notified', async () => {
    const { user } = renderQueue({ route: '/helpdesk/queue?ticket=tk-parent-link' });
    const drawer = await screen.findByRole('dialog', { name: PARENT });
    await user.type(
      await within(drawer).findByRole('textbox', { name: 'Reply as the helpdesk' }),
      'We linked the profiles.',
    );
    await user.click(within(drawer).getByRole('button', { name: 'Send reply' }));
    await waitFor(() => expect(db.get('tickets', 'tk-parent-link')?.status).toBe('answered'));
    expect(await within(drawer).findByText('We linked the profiles.')).toBeInTheDocument();
    const [note] = notificationsOf('u-parent').filter((n) => n.link?.entityId === 'tk-parent-link');
    expect(note?.link?.to).toBe('/helpdesk?ticket=tk-parent-link');
    // reading someone else's ticket was audited once
    expect(auditEntries('helpdesk.ticket_viewed', 'tk-parent-link')).toHaveLength(1);
    expect(auditEntries('helpdesk.ticket_replied', 'tk-parent-link')).toHaveLength(1);
    await waitFor(() => expect(screen.getByText('1 open, 2 answered')).toBeInTheDocument());
  });

  it('closes a ticket with a confirmation', async () => {
    const { user } = renderQueue({ route: '/helpdesk/queue?ticket=tk-treasurer-event' });
    const drawer = await screen.findByRole('dialog', { name: TREASURER });
    await user.click(await within(drawer).findByRole('button', { name: 'Close ticket' }));
    const confirm = await screen.findByRole('alertdialog');
    await user.click(within(confirm).getByRole('button', { name: 'Close ticket' }));
    await waitFor(() => expect(db.get('tickets', 'tk-treasurer-event')?.status).toBe('closed'));
    expect(
      await within(drawer).findByRole('button', { name: 'Reopen ticket' }),
    ).toBeInTheDocument();
  });

  it('cannot answer the answerer own ticket, but can close it', async () => {
    db.upsert('tickets', {
      id: 'tk-admin-own',
      category: 'other',
      subject: 'My own question',
      status: 'open',
      requesterId: 'u-admin',
      chapterId: 'ch-3',
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
      closedAt: null,
    });
    db.upsert('ticketMessages', {
      id: 'tk-admin-own-m1',
      ticketId: 'tk-admin-own',
      authorId: 'u-admin',
      side: 'requester',
      body: 'Hello',
      createdAt: new Date().toISOString(),
    });
    renderQueue({ route: '/helpdesk/queue?ticket=tk-admin-own' });
    const drawer = await screen.findByRole('dialog', { name: 'My own question' });
    expect(
      await within(drawer).findByText(/Someone else on the helpdesk must answer your own ticket/),
    ).toBeInTheDocument();
    expect(within(drawer).queryByRole('textbox')).not.toBeInTheDocument();
    expect(within(drawer).getByRole('button', { name: 'Close ticket' })).toBeInTheDocument();
    expect(auditEntries('helpdesk.ticket_viewed')).toHaveLength(0);
  });

  it('searches in English and Cyrillic and announces the result count', async () => {
    const { user } = renderQueue({ route: '/helpdesk/queue?status=all' });
    await screen.findByRole('button', { name: /Cannot sign in/ });
    const search = screen.getByRole('searchbox', { name: 'Search tickets' });
    await user.type(search, 'телефон');
    expect(await screen.findByText('1 ticket')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: PARENT })).not.toBeInTheDocument();
    await user.clear(search);
    await user.type(search, 'phone');
    expect(await screen.findByRole('button', { name: /Cannot sign in/ })).toBeInTheDocument();
    expect(screen.getByText('1 ticket')).toBeInTheDocument();
    await user.clear(search);
    expect(await screen.findByText('4 tickets')).toBeInTheDocument();
  });

  it('filters by category from the URL', async () => {
    renderQueue({ route: '/helpdesk/queue?status=all&category=technical' });
    expect(await screen.findByRole('button', { name: /Roster export/ })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: PARENT })).not.toBeInTheDocument();
  });

  it('is denied to subjects without helpdesk.answer', async () => {
    for (const options of [
      { persona: 'active_member' as const },
      { persona: 'parent' as const },
      { persona: 'chapter_secretary' as const },
      {
        persona: undefined,
        grants: { roles: [{ role: 'nat_rep' as const, scope: { level: 'national' as const } }] },
      },
    ]) {
      const view = renderQueue({ ...options, persona: options.persona ?? null });
      expect(await screen.findByRole('heading', { name: /don't have access/ })).toBeInTheDocument();
      expect(screen.queryByText('2 open, 1 answered')).not.toBeInTheDocument();
      view.unmount();
    }
  });

  it('allows an Executive Director', async () => {
    renderQueue({
      persona: null,
      grants: { roles: [{ role: 'exec_director', scope: { level: 'national' } }] },
    });
    expect(await screen.findByText('2 open, 1 answered')).toBeInTheDocument();
  });

  it('renders in Bulgarian', async () => {
    renderQueue({ lang: 'bg' });
    expect(await screen.findByText('2 отворени, 1 отговорени')).toBeInTheDocument();
    expect(screen.getAllByText('Моите лични данни').length).toBeGreaterThan(0);
    expect(screen.getAllByText('Събитие').length).toBeGreaterThan(0);
  });

  for (const [lang, theme] of [
    ['en', 'light'],
    ['bg', 'light'],
    ['en', 'dark'],
    ['bg', 'dark'],
  ] as const) {
    it(`has no axe violations in ${lang} (${theme}), list and open drawer`, async () => {
      const list = renderQueue({ lang, theme });
      await screen.findByRole('button', { name: PARENT });
      expect(summarizeViolations(await axeViolations(list.container))).toEqual([]);
      list.unmount();

      renderQueue({ lang, theme, route: '/helpdesk/queue?ticket=tk-parent-link' });
      const drawer = await screen.findByRole('dialog');
      await within(drawer).findByRole('list');
      expect(summarizeViolations(await axeViolations(drawer))).toEqual([]);
    });
  }
});
