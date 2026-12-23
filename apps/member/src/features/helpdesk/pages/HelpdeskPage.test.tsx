import { describe, expect, it } from 'vitest';

import { db } from '@/data/store';
import { auditEntries } from '@/data/mock/testing';
import {
  axeViolations,
  renderWithProviders,
  type RenderWithProvidersOptions,
  screen,
  summarizeViolations,
  waitFor,
  within,
} from '@/test';

import HelpdeskPage from './HelpdeskPage';

function renderPage(options: RenderWithProvidersOptions = {}) {
  const { route = '/helpdesk', ...rest } = options;
  return renderWithProviders(<HelpdeskPage />, { route, path: '/helpdesk', ...rest });
}

const MEMBER_SUBJECT = /Cannot sign in after changing my phone/;

describe('HelpdeskPage', () => {
  it('lists only the caller own tickets with status chips and counts', async () => {
    renderPage();
    expect(await screen.findByRole('button', { name: MEMBER_SUBJECT })).toBeInTheDocument();
    expect(screen.queryByText(/son's profile/)).not.toBeInTheDocument();
    const filter = screen.getByRole('radiogroup', { name: 'Show tickets' });
    expect(within(filter).getByRole('radio', { name: /^All\s?1$/ })).toBeInTheDocument();
    expect(within(filter).getByRole('radio', { name: /^Answered\s?1$/ })).toBeInTheDocument();
    expect(within(filter).getByRole('radio', { name: /^Open\s?0$/ })).toBeInTheDocument();
    expect(screen.getByText('Answered, your turn')).toBeInTheDocument();
    expect(screen.getByText(/do not write passwords/i)).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'Open the queue' })).not.toBeInTheDocument();
  });

  it('shows a parent only their own tickets', async () => {
    renderPage({ persona: 'parent' });
    expect(
      await screen.findByRole('button', { name: /son's profile is not linked/ }),
    ).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: MEMBER_SUBJECT })).not.toBeInTheDocument();
  });

  it('filters by status and offers to clear the filter', async () => {
    const { user } = renderPage();
    await screen.findByRole('button', { name: MEMBER_SUBJECT });
    await user.click(screen.getByRole('radio', { name: /^Closed/ }));
    expect(await screen.findByText('No tickets match')).toBeInTheDocument();
    await user.click(screen.getAllByRole('button', { name: 'Clear filters' })[0] as HTMLElement);
    expect(await screen.findByRole('button', { name: MEMBER_SUBJECT })).toBeInTheDocument();
  });

  it('opens the drawer from the list and from ?ticket=, replies, closes and reopens', async () => {
    const { user } = renderPage({ route: '/helpdesk?ticket=tk-member-login' });
    const drawer = await screen.findByRole('dialog', { name: MEMBER_SUBJECT });
    const thread = within(drawer).getByRole('list', { name: 'Messages' });
    expect(within(thread).getAllByRole('listitem')).toHaveLength(2);
    expect(within(thread).getByText('Helpdesk')).toBeInTheDocument();
    // requesters see no requester details
    expect(within(drawer).queryByText('From')).not.toBeInTheDocument();
    expect(auditEntries('helpdesk.ticket_viewed')).toHaveLength(0);

    await user.type(
      within(drawer).getByRole('textbox', { name: /Your reply/ }),
      'Thanks, it works',
    );
    await user.click(within(drawer).getByRole('button', { name: 'Send reply' }));
    await waitFor(() => expect(within(drawer).getAllByRole('listitem')).toHaveLength(3));
    expect(within(drawer).getAllByText('Open').length).toBeGreaterThan(0);
    expect(within(drawer).getAllByText('You')).toHaveLength(2);

    await user.click(within(drawer).getByRole('button', { name: 'Close ticket' }));
    const confirm = await screen.findByRole('alertdialog');
    await user.click(within(confirm).getByRole('button', { name: 'Close ticket' }));
    expect(await within(drawer).findByText(/This ticket is closed/)).toBeInTheDocument();
    expect(within(drawer).queryByRole('textbox')).not.toBeInTheDocument();

    await user.click(within(drawer).getByRole('button', { name: 'Reopen ticket' }));
    expect(await within(drawer).findByRole('textbox', { name: /Your reply/ })).toBeInTheDocument();
  });

  it("shows not-found for someone else's ticket without leaking anything", async () => {
    renderPage({ route: '/helpdesk?ticket=tk-parent-link' });
    const drawer = await screen.findByRole('dialog');
    expect(await within(drawer).findByText('Ticket not found')).toBeInTheDocument();
    expect(within(drawer).queryByText(/son's profile/)).not.toBeInTheDocument();
  });

  it('raises a ticket: field errors, success toast and the drawer on the new ticket', async () => {
    const { user } = renderPage();
    await screen.findByRole('button', { name: MEMBER_SUBJECT });
    await user.click(screen.getByRole('button', { name: 'New ticket' }));
    const dialog = await screen.findByRole('dialog', { name: 'New ticket' });
    await user.click(within(dialog).getByRole('button', { name: 'Send ticket' }));
    expect(await within(dialog).findAllByText('This field is required.')).not.toHaveLength(0);

    await user.click(within(dialog).getByRole('combobox', { name: /What is it about/ }));
    await user.click(await screen.findByRole('option', { name: 'My account or sign-in' }));
    await user.type(
      within(dialog).getByRole('textbox', { name: /Subject/ }),
      'I cannot change my phone number',
    );
    await user.type(
      within(dialog).getByRole('textbox', { name: /Message/ }),
      'The change does not save.',
    );
    await user.click(within(dialog).getByRole('button', { name: 'Send ticket' }));

    expect(await screen.findByText('Your ticket was sent.')).toBeInTheDocument();
    const drawer = await screen.findByRole('dialog', { name: 'I cannot change my phone number' });
    expect(within(drawer).getAllByText('Open').length).toBeGreaterThan(0);
    expect(db.count('tickets', (t) => t.requesterId === 'u-member')).toBe(2);
  });

  it('refuses a sixth open ticket with the cap message', async () => {
    for (let i = 0; i < 4; i += 1) {
      db.upsert('tickets', {
        id: `tk-fill-${i}`,
        category: 'other',
        subject: `Fill ${i}`,
        status: 'open',
        requesterId: 'u-member',
        chapterId: 'ch-1',
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
        closedAt: null,
      });
    }
    const { user } = renderPage();
    await screen.findByRole('button', { name: MEMBER_SUBJECT });
    await user.click(screen.getByRole('button', { name: 'New ticket' }));
    const dialog = await screen.findByRole('dialog', { name: 'New ticket' });
    await user.click(within(dialog).getByRole('combobox', { name: /What is it about/ }));
    await user.click(await screen.findByRole('option', { name: 'Something else' }));
    await user.type(within(dialog).getByRole('textbox', { name: /Subject/ }), 'Sixth');
    await user.type(within(dialog).getByRole('textbox', { name: /Message/ }), 'Too many');
    await user.click(within(dialog).getByRole('button', { name: 'Send ticket' }));
    expect(await within(dialog).findByText(/already have 5 tickets waiting/)).toBeInTheDocument();
  });

  it('shows the queue link and the own-ticket notice to an answerer', async () => {
    const { user } = renderPage({ persona: 'sysadmin' });
    expect(await screen.findByRole('link', { name: 'Open the queue' })).toBeInTheDocument();
    expect(await screen.findByText(/No tickets match|You have not asked/)).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'New ticket' }));
    const dialog = await screen.findByRole('dialog', { name: 'New ticket' });
    await user.click(within(dialog).getByRole('combobox', { name: /What is it about/ }));
    await user.click(await screen.findByRole('option', { name: 'Something else' }));
    await user.type(within(dialog).getByRole('textbox', { name: /Subject/ }), 'Admin question');
    await user.type(within(dialog).getByRole('textbox', { name: /Message/ }), 'Hello');
    await user.click(within(dialog).getByRole('button', { name: 'Send ticket' }));
    const drawer = await screen.findByRole('dialog', { name: 'Admin question' });
    expect(
      await within(drawer).findByText(/Someone else on the helpdesk must answer your own ticket/),
    ).toBeInTheDocument();
    expect(within(drawer).queryByRole('textbox')).not.toBeInTheDocument();
    expect(within(drawer).getByRole('button', { name: 'Close ticket' })).toBeInTheDocument();
  });

  it('shows the empty state and the permission-denied state', async () => {
    db.remove('tickets', 'tk-member-login');
    renderPage();
    expect(await screen.findByText('You have not asked for help yet')).toBeInTheDocument();
  });

  it('is denied when nobody is signed in', async () => {
    renderPage({ persona: null });
    expect(await screen.findByRole('heading', { name: /don't have access/ })).toBeInTheDocument();
  });

  it('renders in Bulgarian', async () => {
    renderPage({ lang: 'bg' });
    expect(await screen.findByRole('heading', { level: 1, name: 'Помощ' })).toBeInTheDocument();
    expect(await screen.findByText('Отговорена, твой ред')).toBeInTheDocument();
    expect(screen.getByText('Моят профил или влизане')).toBeInTheDocument();
  });

  for (const [lang, theme] of [
    ['en', 'light'],
    ['bg', 'light'],
    ['en', 'dark'],
    ['bg', 'dark'],
  ] as const) {
    it(`has no axe violations in ${lang} (${theme}), list and open drawer`, async () => {
      const list = renderPage({ lang, theme, route: '/helpdesk' });
      await screen.findByRole('button', { name: MEMBER_SUBJECT });
      expect(summarizeViolations(await axeViolations(list.container))).toEqual([]);
      list.unmount();

      renderPage({ lang, theme, route: '/helpdesk?ticket=tk-member-login' });
      const drawer = await screen.findByRole('dialog');
      await within(drawer).findByRole('list');
      expect(summarizeViolations(await axeViolations(drawer))).toEqual([]);
    });
  }
});
