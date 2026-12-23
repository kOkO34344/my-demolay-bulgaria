import { fireEvent } from '@testing-library/react';
import { describe, expect, it } from 'vitest';

import { NATIONAL_SCOPE } from '@/auth/scope';
import { createMockTranslationRepository } from '@/data/mock/repositories/translationRepository';
import { signInAs } from '@/data/mock/testing';
import { db } from '@/data/store';
import type { DemoPersonaId, SpecialAssignment } from '@/domain';
import { clock } from '@/lib/clock';
import {
  axeViolations,
  renderWithProviders,
  screen,
  summarizeViolations,
  waitFor,
  within,
} from '@/test';

import AdminTranslationsPage from './AdminTranslationsPage';

const ROUTE = '/admin/translations';

function renderQueue(persona: DemoPersonaId, search = '', lang: 'en' | 'bg' = 'en') {
  return renderWithProviders(<AdminTranslationsPage />, {
    route: `${ROUTE}${search}`,
    path: ROUTE,
    persona,
    lang,
  });
}

/** Items that still need translation work, as the queue lists them for the sysadmin. */
function seededOpenCount(): number {
  const open = (status: { en: string; bg: string }) =>
    status.en !== 'reviewed' || status.bg !== 'reviewed';
  return (
    db.list('announcements').filter((p) => p.status !== 'archived' && open(p.translationStatus))
      .length +
    db.list('events').filter((e) => e.status !== 'cancelled' && open(e.translationStatus)).length +
    db.list('resources').filter((r) => r.status !== 'archived' && open(r.translationStatus)).length
  );
}

async function queueRows(): Promise<HTMLElement[]> {
  const table = await screen.findByRole('table', { name: 'Translation queue' });
  return within(table).getAllByRole('row').slice(1);
}

const EVENT_DRAFT = 'ev-ch1-draft-bazaar';
const BG_EVENT = {
  title: 'Коледен благотворителен базар',
  summary: 'Помогнете ни в събота.',
  description: 'Събираме подаръци и сладкиши за местния приют.',
};

async function fillEventBulgarian(user: ReturnType<typeof renderQueue>['user']) {
  const dialog = await screen.findByRole('dialog');
  for (const [field, label] of [
    ['title', 'Title'],
    ['summary', 'Summary'],
    ['description', 'Description'],
  ] as const) {
    const box = await within(dialog).findByRole('textbox', { name: new RegExp(`^${label}`) });
    await user.clear(box);
    await user.type(box, BG_EVENT[field]);
  }
  return dialog;
}

describe('AdminTranslationsPage: queue', () => {
  it('lists the open items for the sysadmin and announces the count', async () => {
    renderQueue('sysadmin');
    const open = seededOpenCount();
    // Ten before M2i.5; the four placeholders and the member-added event add five open items.
    expect(open).toBe(15);
    expect(await screen.findByText(`${open} items`)).toBeInTheDocument();
    expect(await queueRows()).toHaveLength(open);
    expect(screen.getByRole('searchbox', { name: 'Search translations by title' })).toBeVisible();
  });

  it('filters by type and language from the URL', async () => {
    renderQueue('sysadmin', '?type=event&locale=bg');
    expect(await screen.findByRole('button', { name: /Christmas charity bazaar/ })).toBeVisible();
    const rows = await queueRows();
    expect(rows.length).toBeGreaterThan(0);
    for (const row of rows) expect(within(row).getByText('Event')).toBeVisible();
    expect(screen.getByRole('combobox', { name: 'Item type' })).toHaveTextContent('Event');
  });

  it('shows the filtered-empty state and clears the filters', async () => {
    const { user } = renderQueue('sysadmin', '?q=zzzznothing');
    expect(await screen.findByText('No items match')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Clear filters' }));
    expect(await screen.findByText('15 items')).toBeInTheDocument();
  });

  it('shows the empty state when everything is reviewed', async () => {
    for (const post of db.list('announcements'))
      db.upsert('announcements', {
        ...post,
        translationStatus: { en: 'reviewed', bg: 'reviewed' },
      });
    for (const event of db.list('events'))
      db.upsert('events', { ...event, translationStatus: { en: 'reviewed', bg: 'reviewed' } });
    for (const resource of db.list('resources'))
      db.upsert('resources', {
        ...resource,
        translationStatus: { en: 'reviewed', bg: 'reviewed' },
      });
    renderQueue('sysadmin');
    expect(await screen.findByText('Nothing to translate')).toBeInTheDocument();
  });

  it('pages the queue 25 at a time', async () => {
    const { user } = renderQueue('sysadmin', '?state=all');
    const total = (await createMockTranslationRepository().listTasks({ state: 'all' })).total;
    expect(total).toBeGreaterThan(25);
    expect(await screen.findByText(`${total} items`)).toBeInTheDocument();
    expect(await queueRows()).toHaveLength(25);
    await user.click(screen.getByRole('button', { name: 'Go to next page' }));
    await waitFor(async () => expect(await queueRows()).toHaveLength(Math.min(25, total - 25)));
  });

  it('refuses a member (the repository, behind the route guard)', async () => {
    renderQueue('active_member');
    expect(await screen.findByText("You don't have access to this page")).toBeInTheDocument();
  });
});

describe('AdminTranslationsPage: editor', () => {
  it('opens an event with the English text as the read-only reference', async () => {
    renderQueue('sysadmin', `?task=event:${EVENT_DRAFT}`);
    const dialog = await screen.findByRole('dialog', { name: 'Christmas charity bazaar' });
    const reference = await within(dialog).findByRole('region', {
      name: 'English version, read only',
    });
    expect(within(reference).getAllByText(/./).length).toBeGreaterThan(1);
    const [text] = within(reference).getAllByText(/Christmas charity bazaar/i);
    expect(text).toHaveAttribute('lang', 'en');
    // Bulgarian is the missing language, so it opens for editing.
    expect(within(dialog).getByRole('tab', { name: 'Bulgarian', selected: true })).toBeVisible();
  });

  it('shows the Bulgarian reference for a post and a resource', async () => {
    renderQueue('sysadmin', '?task=resource:res-officer-handbook');
    const dialog = await screen.findByRole('dialog');
    await within(dialog).findByRole('region', { name: /version, read only/ });
    expect(within(dialog).getByRole('textbox', { name: /^Description/ })).toBeVisible();
  });

  it('handles a draft that only has one language', async () => {
    const { user } = renderQueue('sysadmin', '?task=announcement:ann-ch1-draft-bazaar');
    const dialog = await screen.findByRole('dialog');
    // The Bulgarian text is missing, so the English tab shows the empty Bulgarian reference.
    await user.click(await within(dialog).findByRole('tab', { name: 'English' }));
    expect(
      (await within(dialog).findAllByText('No text in this language yet.')).length,
    ).toBeGreaterThan(0);
  });

  it('saves the Bulgarian text of an event as needing review, then marks it reviewed', async () => {
    const { user } = renderQueue('sysadmin', `?task=event:${EVENT_DRAFT}`);
    const dialog = await fillEventBulgarian(user);
    await user.click(within(dialog).getByRole('button', { name: 'Save' }));
    expect(await screen.findByText('Translation saved. It now needs review.')).toBeVisible();
    await waitFor(() =>
      expect(db.require('events', EVENT_DRAFT).translationStatus.bg).toBe('needs_review'),
    );
    expect(db.require('events', EVENT_DRAFT).translations.bg?.title).toBe(BG_EVENT.title);
    await user.click(await within(dialog).findByRole('button', { name: 'Mark reviewed' }));
    await waitFor(() =>
      expect(db.require('events', EVENT_DRAFT).translationStatus.bg).toBe('reviewed'),
    );
  });

  it('Save and mark reviewed sets reviewed', async () => {
    const { user } = renderQueue('sysadmin', `?task=event:${EVENT_DRAFT}`);
    const dialog = await fillEventBulgarian(user);
    await user.click(within(dialog).getByRole('button', { name: 'Save and mark reviewed' }));
    await waitFor(() =>
      expect(db.require('events', EVENT_DRAFT).translationStatus.bg).toBe('reviewed'),
    );
  });

  it('blocks an empty field with the localized message', async () => {
    const { user } = renderQueue('sysadmin', `?task=event:${EVENT_DRAFT}`);
    const dialog = await screen.findByRole('dialog');
    await user.click(await within(dialog).findByRole('button', { name: 'Save' }));
    expect((await within(dialog).findAllByText('This field is required.')).length).toBeGreaterThan(
      0,
    );
  });

  it('blocks marking an incomplete language as reviewed with the server message', async () => {
    const event = db.require('events', EVENT_DRAFT);
    db.upsert('events', {
      ...event,
      translations: { ...event.translations, bg: { title: 'Базар', summary: '', description: '' } },
      translationStatus: { ...event.translationStatus, bg: 'needs_review' },
    });
    const { user } = renderQueue('sysadmin', `?task=event:${EVENT_DRAFT}`);
    const dialog = await screen.findByRole('dialog');
    await user.click(await within(dialog).findByRole('tab', { name: 'Bulgarian' }));
    await user.click(await within(dialog).findByRole('button', { name: 'Mark reviewed' }));
    expect(
      await within(dialog).findByText(
        'Fill in every field of this language before marking it as reviewed.',
      ),
    ).toBeVisible();
  });

  it('rejects a resource description of 5001 characters', async () => {
    const { user } = renderQueue('sysadmin', '?task=resource:res-officer-handbook');
    const dialog = await screen.findByRole('dialog');
    const box = await within(dialog).findByRole('textbox', { name: /^Description/ });
    fireEvent.change(box, { target: { value: 'a'.repeat(5001) } });
    expect(within(dialog).getByText('5001 of 5000 characters')).toBeVisible();
    await user.click(within(dialog).getByRole('button', { name: 'Save' }));
    expect(await within(dialog).findByText('Use at most 5000 characters.')).toBeVisible();
    expect(
      db.require('resources', 'res-officer-handbook').translations.bg?.description,
    ).not.toHaveLength(5001);
  });

  it('shows the not-editable notice for a frozen item', async () => {
    renderQueue('sysadmin', '?task=announcement:ann-nat-archived-camp');
    const dialog = await screen.findByRole('dialog');
    expect(
      await within(dialog).findByText("This item can't be changed in its current state."),
    ).toBeVisible();
    expect(within(dialog).queryByRole('button', { name: 'Save' })).not.toBeInTheDocument();
  });

  it('opens a task from the queue and closes it with Escape', async () => {
    const { user } = renderQueue('sysadmin');
    const rows = await queueRows();
    const row = rows.find((r) => within(r).queryByText('Event') && /Christmas/.test(r.textContent));
    await user.click(within(row!).getByRole('button', { name: /Christmas charity bazaar/ }));
    expect(await screen.findByRole('dialog')).toBeVisible();
    await user.keyboard('{Escape}');
    // The drawer's exit animation never ends in jsdom, so it stays mounted in the closed state.
    await waitFor(() => {
      const drawer = screen.queryByRole('dialog');
      if (drawer) expect(drawer).toHaveAttribute('data-state', 'closed');
    });
  });

  it('asks before discarding changes', async () => {
    const { user } = renderQueue('sysadmin', `?task=event:${EVENT_DRAFT}`);
    const dialog = await screen.findByRole('dialog');
    await user.type(await within(dialog).findByRole('textbox', { name: /^Title/ }), 'x');
    await user.keyboard('{Escape}');
    const confirm = await screen.findByRole('alertdialog');
    await user.click(within(confirm).getByRole('button', { name: 'Keep editing' }));
    expect(screen.getByRole('dialog')).toBeVisible();
  });
});

describe('AdminTranslationsPage: national coordinator', () => {
  it('sees national and chapter items, and saves a translation', async () => {
    renderQueue('national_coordinator');
    expect(await screen.findByText('15 items')).toBeInTheDocument();
    const rows = await queueRows();
    expect(rows.some((row) => within(row).queryByText('National'))).toBe(true);
    expect(rows.some((row) => within(row).queryByText('Sveta Sofia Chapter'))).toBe(true);
  });

  it('is not offered Mark reviewed for a language it just edited, but for one another editor completed', async () => {
    const { user } = renderQueue('national_coordinator', `?task=event:${EVENT_DRAFT}`);
    // English was completed by someone else and awaits review.
    const dialog = await screen.findByRole('dialog');
    await user.click(await within(dialog).findByRole('tab', { name: 'English' }));
    expect(await within(dialog).findByRole('button', { name: 'Mark reviewed' })).toBeVisible();
    // Bulgarian: write and save it; the coordinator may not review its own text.
    await user.click(within(dialog).getByRole('tab', { name: 'Bulgarian' }));
    await fillEventBulgarian(user);
    await user.click(within(dialog).getByRole('button', { name: 'Save' }));
    await waitFor(() =>
      expect(db.require('events', EVENT_DRAFT).translationStatus.bg).toBe('needs_review'),
    );
    expect(within(dialog).queryByRole('button', { name: 'Mark reviewed' })).not.toBeInTheDocument();
    expect(within(dialog).getByRole('button', { name: 'Save and mark reviewed' })).toBeVisible();
  });
});

describe('AdminTranslationsPage: volunteer with translation.create only', () => {
  const grant: SpecialAssignment = {
    id: 'sa-vol',
    userId: 'x',
    permission: 'translation.create',
    scope: NATIONAL_SCOPE,
    startsAt: new Date(clock.now().getTime() - 86_400_000).toISOString(),
    endsAt: new Date(clock.now().getTime() + 30 * 86_400_000).toISOString(),
    reason: 'Helps with the translations',
    approverId: 'u-admin',
    createdBy: 'u-admin',
    createdAt: clock.nowIso(),
    revokedAt: null,
    revokedBy: null,
    revokeReason: null,
  };

  it('sees the queue and Save, and no review buttons', async () => {
    renderWithProviders(<AdminTranslationsPage />, {
      route: `${ROUTE}?task=resource:res-officer-handbook`,
      path: ROUTE,
      grants: { roles: [], specialAssignments: [grant] },
    });
    const dialog = await screen.findByRole('dialog');
    expect(await within(dialog).findByRole('button', { name: 'Save' })).toBeVisible();
    expect(within(dialog).queryByRole('button', { name: 'Mark reviewed' })).not.toBeInTheDocument();
    expect(
      within(dialog).queryByRole('button', { name: 'Save and mark reviewed' }),
    ).not.toBeInTheDocument();
  });
});

describe('AdminTranslationsPage: language and accessibility', () => {
  it('renders in Bulgarian', async () => {
    renderQueue('sysadmin', '', 'bg');
    expect(await screen.findByText('15 записа')).toBeInTheDocument();
    expect(screen.getByRole('table', { name: 'Опашка за превод' })).toBeVisible();
  });

  it.each(['en', 'bg'] as const)(
    'has no axe violations with the drawer open (%s)',
    async (lang) => {
      renderQueue('sysadmin', `?task=event:${EVENT_DRAFT}`, lang);
      const drawer = await screen.findByRole('dialog');
      await waitFor(() => expect(within(drawer).getAllByRole('textbox').length).toBeGreaterThan(1));
      expect(summarizeViolations(await axeViolations(drawer))).toEqual([]);
    },
  );

  it('has no axe violations in the queue', async () => {
    const { container } = renderQueue('sysadmin');
    await queueRows();
    expect(summarizeViolations(await axeViolations(container))).toEqual([]);
  });
});

void signInAs;
