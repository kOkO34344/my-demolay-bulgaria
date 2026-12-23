import { fireEvent, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { chapterScope } from '@/auth';
import { ValidationError } from '@/data/errors';
import { repositories } from '@/data/registry';
import { signInAsUser } from '@/data/mock/testing';
import { db } from '@/data/store';
import type { DemoPersonaId, Locale } from '@/domain';
import type * as Images from '@/lib/images';
import { axeViolations, renderWithProviders, screen, summarizeViolations, within } from '@/test';
import type { CustomGrants } from '@/data/mock/testing';

import EventEditorPage from './EventEditorPage';

vi.mock('@/lib/images', async (importOriginal) => ({
  ...(await importOriginal<typeof Images>()),
  preparePhoto: vi.fn(() =>
    Promise.resolve({ src: 'data:image/png;base64,iVBORw0KGgo=', width: 1, height: 1 }),
  ),
}));

afterEach(() => {
  vi.restoreAllMocks();
});

const DESTINATIONS = [
  { path: '/events/:eventId/edit', element: <p>EDIT PAGE</p> },
  { path: '/events/:eventId', element: <p>DETAIL PAGE</p> },
  { path: '/events', element: <p>LIST PAGE</p> },
];

interface Options {
  persona?: DemoPersonaId;
  grants?: CustomGrants;
  lang?: Locale;
}

function renderCreate(options: Options = {}) {
  return renderWithProviders(<EventEditorPage />, {
    route: '/events/new',
    path: '/events/new',
    routes: DESTINATIONS,
    persona: options.grants ? undefined : (options.persona ?? 'chapter_chairman'),
    grants: options.grants,
    lang: options.lang,
  });
}

function renderEdit(eventId: string, options: Options = {}) {
  return renderWithProviders(<EventEditorPage />, {
    route: `/events/${eventId}/edit`,
    path: '/events/:eventId/edit',
    routes: DESTINATIONS.slice(1),
    persona: options.persona ?? 'chapter_chairman',
    lang: options.lang,
  });
}

type Rendered = ReturnType<typeof renderCreate>;

/** One input event per field: typing long texts key by key is slow. */
async function fill(user: Rendered['user'], field: HTMLElement, text: string) {
  await user.click(field);
  await user.paste(text);
}

function setValue(label: string | RegExp, value: string) {
  fireEvent.change(screen.getByLabelText(label), { target: { value } });
}

async function fillLanguage(
  user: Rendered['user'],
  lang: 'English' | 'Bulgarian',
  text: { title: string; summary: string; description: string; place: string },
) {
  await user.click(screen.getByRole('tab', { name: new RegExp(`^${lang}`) }));
  await fill(user, screen.getByRole('textbox', { name: /^Title/ }), text.title);
  await fill(user, screen.getByRole('textbox', { name: /^Summary/ }), text.summary);
  await fill(user, screen.getByRole('textbox', { name: /^Description/ }), text.description);
  await fill(user, screen.getByRole('textbox', { name: /^Place name/ }), text.place);
}

const EN = {
  title: 'Spring hike',
  summary: 'A walk on Vitosha.',
  description: 'Bring water.',
  place: 'Vitosha',
};
const BG = {
  title: 'Пролетен поход',
  summary: 'Разходка по Витоша.',
  description: 'Носете вода.',
  place: 'Витоша',
};

function fillSchedule() {
  setValue('Start date', '2027-04-10');
  setValue('Start time', '09:00');
}

async function openActions() {
  return screen.findByRole('group', { name: 'Actions' });
}

describe('EventEditorPage: create', () => {
  it('lets the Chairman save a draft, and goes to the editor', async () => {
    const create = vi.spyOn(repositories.events, 'create');
    const { user } = renderCreate();
    await openActions();
    await fill(user, screen.getByRole('textbox', { name: /^Title/ }), EN.title);
    fillSchedule();
    // The end follows the start by two hours.
    expect(screen.getByLabelText('End time')).toHaveValue('11:00');
    await user.click(within(await openActions()).getByRole('button', { name: 'Save draft' }));

    expect(await screen.findByText('EDIT PAGE')).toBeInTheDocument();
    expect(create).toHaveBeenCalledWith(
      expect.objectContaining({ publish: false, participantVisibility: 'members' }),
    );
    const stored = db.list('events').find((e) => e.translations.en?.title === EN.title);
    expect(stored).toMatchObject({ status: 'draft', chapterId: 'ch-1', obligatoryDay: null });
  });

  it('publishes a new event after the confirmation, in both languages', async () => {
    const create = vi.spyOn(repositories.events, 'create');
    const { user } = renderCreate();
    await openActions();
    await fillLanguage(user, 'English', EN);
    await fillLanguage(user, 'Bulgarian', BG);
    fillSchedule();
    await user.click(within(await openActions()).getByRole('button', { name: 'Publish' }));
    const dialog = await screen.findByRole('alertdialog', { name: 'Publish this event?' });
    await user.click(within(dialog).getByRole('button', { name: 'Publish' }));

    expect(await screen.findByText('DETAIL PAGE')).toBeInTheDocument();
    expect(create).toHaveBeenCalledWith(expect.objectContaining({ publish: true }));
    expect(db.list('events').find((e) => e.translations.bg?.title === BG.title)?.status).toBe(
      'published',
    );
  });

  it('refuses to publish while the Bulgarian text is missing, and shows the Bulgarian tab', async () => {
    const create = vi.spyOn(repositories.events, 'create');
    const { user } = renderCreate();
    await openActions();
    await fillLanguage(user, 'English', EN);
    fillSchedule();
    await user.click(within(await openActions()).getByRole('button', { name: 'Publish' }));
    const dialog = await screen.findByRole('alertdialog');
    await user.click(within(dialog).getByRole('button', { name: 'Publish' }));

    await waitFor(() =>
      expect(screen.getByRole('tab', { name: /^Bulgarian/ })).toHaveAttribute(
        'data-state',
        'active',
      ),
    );
    expect(await screen.findAllByText(/Add the Bulgarian version\./)).not.toHaveLength(0);
    expect(create).not.toHaveBeenCalled();
  });

  it('shows a server field error under its field and on its language tab', async () => {
    vi.spyOn(repositories.events, 'create').mockRejectedValueOnce(
      new ValidationError({
        'translations.bg.title': 'validation.required',
        capacity: 'validation.tooBig',
      }),
    );
    const { user } = renderCreate();
    await openActions();
    await fill(user, screen.getByRole('textbox', { name: /^Title/ }), EN.title);
    fillSchedule();
    await user.click(within(await openActions()).getByRole('button', { name: 'Save draft' }));
    await waitFor(() =>
      expect(screen.getByRole('tab', { name: /^Bulgarian/ })).toHaveAttribute(
        'data-state',
        'active',
      ),
    );
    expect(await screen.findByText('This field is required.')).toBeInTheDocument();
  });

  it('shows a form-level conflict as an alert', async () => {
    const { ConflictError } = await import('@/data/errors');
    vi.spyOn(repositories.events, 'create').mockRejectedValueOnce(
      new ConflictError('eventsDb.errors.invalidTransition'),
    );
    const { user } = renderCreate();
    await openActions();
    await fill(user, screen.getByRole('textbox', { name: /^Title/ }), EN.title);
    fillSchedule();
    await user.click(within(await openActions()).getByRole('button', { name: 'Save draft' }));
    expect(await screen.findByRole('alert')).toHaveTextContent(
      "This event can't be changed in its current state.",
    );
  });

  it('saves the image after the event exists and can remove it again', async () => {
    const setImage = vi.spyOn(repositories.events, 'setImage');
    const { user } = renderCreate();
    await openActions();
    const input = screen.getByTestId('event-image-input');
    await user.upload(input, new File(['x'], 'photo.png', { type: 'image/png' }));
    const preview = await waitFor(() => {
      const img = document.querySelector('img[src^="data:image/png"]');
      expect(img).not.toBeNull();
      return img as HTMLImageElement;
    });
    expect(preview).toHaveAttribute('alt', '');
    expect(screen.getByText('Do not upload photos of members.')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Remove the image' }));
    expect(document.querySelector('img[src^="data:image/png"]')).toBeNull();
    await user.upload(input, new File(['x'], 'photo.png', { type: 'image/png' }));
    await screen.findByRole('button', { name: 'Replace the image' });

    await fill(user, screen.getByRole('textbox', { name: /^Title/ }), EN.title);
    fillSchedule();
    await user.click(within(await openActions()).getByRole('button', { name: 'Save draft' }));
    expect(await screen.findByText('EDIT PAGE', {}, { timeout: 10000 })).toBeInTheDocument();
    expect(setImage).toHaveBeenCalledWith(expect.any(String), {
      src: 'data:image/png;base64,iVBORw0KGgo=',
    });
    expect(db.list('events').find((e) => e.translations.en?.title === EN.title)?.imageUrl).toMatch(
      /^data:image\/png/,
    );
  });

  it('tags the event with an obligatory day, changes it and clears it', async () => {
    const create = vi.spyOn(repositories.events, 'create');
    const { user } = renderCreate();
    await openActions();
    expect(screen.getByRole('radio', { name: 'All members see who replied' })).toBeChecked();
    const select = screen.getByRole('combobox', { name: /One of the seven obligatory days/ });
    expect(select).toHaveTextContent('None');
    await user.click(select);
    await user.click(await screen.findByRole('option', { name: 'Educational Day' }));
    await user.click(screen.getByRole('combobox', { name: /One of the seven obligatory days/ }));
    await user.click(await screen.findByRole('option', { name: "Parents' Day" }));
    await user.click(screen.getByRole('combobox', { name: /One of the seven obligatory days/ }));
    await user.click(await screen.findByRole('option', { name: 'None' }));
    await user.click(screen.getByRole('combobox', { name: /One of the seven obligatory days/ }));
    await user.click(await screen.findByRole('option', { name: 'Educational Day' }));
    await fill(user, screen.getByRole('textbox', { name: /^Title/ }), EN.title);
    fillSchedule();
    await user.click(within(await openActions()).getByRole('button', { name: 'Save draft' }));
    await screen.findByText('EDIT PAGE');
    expect(create).toHaveBeenCalledWith(expect.objectContaining({ obligatoryDay: 'educational' }));
  });

  it('warns before leaving with unsaved changes', async () => {
    const { user } = renderCreate();
    await openActions();
    await fill(user, screen.getByRole('textbox', { name: /^Title/ }), 'x');
    const event = new Event('beforeunload', { cancelable: true });
    window.dispatchEvent(event);
    expect(event.defaultPrevented).toBe(true);
  });
});

describe('EventEditorPage: who may use it', () => {
  it.each(['chapter_secretary', 'active_member', 'parent', 'chapter_treasurer'] as const)(
    'shows %s the permission-denied page on both routes',
    async (persona) => {
      const created = renderCreate({ persona });
      expect(
        await screen.findByRole('heading', {
          level: 1,
          name: "You don't have access to this page",
        }),
      ).toBeInTheDocument();
      created.unmount();
      renderEdit('ev-ch1-installation', { persona });
      expect(
        await screen.findByRole('heading', {
          level: 1,
          name: "You don't have access to this page",
        }),
      ).toBeInTheDocument();
    },
  );

  it('gives the coordinator the National scope and every chapter, the Chairman one fixed scope', async () => {
    const coordinator = renderCreate({ persona: 'national_coordinator' });
    const select = await screen.findByRole('combobox', { name: /Organised by/ });
    await coordinator.user.click(select);
    const options = (await screen.findAllByRole('option')).map((o) => o.textContent);
    expect(options).toContain('National');
    expect(options.length).toBeGreaterThan(2);
    coordinator.unmount();

    renderCreate({ persona: 'chapter_chairman' });
    await openActions();
    expect(screen.queryByRole('combobox', { name: /Organised by/ })).not.toBeInTheDocument();
  });

  it('lets a holder of event.create alone save a draft, and never shows the permission-denied page', async () => {
    const now = Date.now();
    const { user } = renderCreate({
      grants: {
        specialAssignments: [
          {
            id: 'x',
            userId: 'x',
            permission: 'event.create',
            scope: chapterScope('ch-1'),
            startsAt: new Date(now - 86_400_000).toISOString(),
            endsAt: new Date(now + 86_400_000 * 30).toISOString(),
            reason: 'test',
            approverId: 'u-officer',
            createdBy: 'u-officer',
            createdAt: new Date(now - 86_400_000).toISOString(),
            revokedAt: null,
            revokedBy: null,
            revokeReason: null,
          },
        ],
      },
    });
    await openActions();
    expect(screen.queryByRole('button', { name: 'Publish' })).not.toBeInTheDocument();
    expect(screen.getByText(/A Chairman or national officer publishes drafts/)).toBeInTheDocument();
    await fill(user, screen.getByRole('textbox', { name: /^Title/ }), EN.title);
    fillSchedule();
    await user.click(within(await openActions()).getByRole('button', { name: 'Save draft' }));
    // No edit route for this holder: the draft is not readable by them either, so the list opens.
    expect(await screen.findByText('LIST PAGE')).toBeInTheDocument();
    expect(
      await screen.findByText('Draft saved. A Chairman or national officer publishes it.'),
    ).toBeInTheDocument();
  });
});

describe('EventEditorPage: edit', () => {
  it('completes and publishes the draft of the Christmas bazaar', async () => {
    const publish = vi.spyOn(repositories.events, 'publish');
    const { user } = renderEdit('ev-ch1-draft-bazaar');
    await openActions();
    const place = screen.getByRole('textbox', { name: /^Place name/ });
    expect(screen.getByRole('textbox', { name: /^Title/ })).toHaveValue(
      db.get('events', 'ev-ch1-draft-bazaar')?.translations.en?.title,
    );
    expect(place).toBeInTheDocument();
    await fillLanguage(user, 'Bulgarian', {
      title: 'Коледен базар',
      summary: 'Благотворителен базар.',
      description: 'Търсим доброволци.',
      place: 'Читалище',
    });
    await user.click(await screen.findByRole('tab', { name: /^English/ }));
    const englishPlace = screen.getByRole('textbox', { name: /^Place name/ });
    if ((englishPlace as HTMLInputElement).value === '')
      await fill(user, englishPlace, 'Community hall');
    await user.click(within(await openActions()).getByRole('button', { name: 'Publish' }));
    const dialog = await screen.findByRole('alertdialog');
    await user.click(within(dialog).getByRole('button', { name: 'Publish' }));
    expect(await screen.findByText('DETAIL PAGE')).toBeInTheDocument();
    expect(publish).toHaveBeenCalled();
    expect(db.get('events', 'ev-ch1-draft-bazaar')?.status).toBe('published');
  });

  it('warns that participants are notified when a material field changes', async () => {
    renderEdit('ev-ch1-installation');
    await openActions();
    expect(screen.queryByText(/will be notified about the change/)).not.toBeInTheDocument();
    setValue('Start time', '07:15');
    expect(await screen.findByText(/participants will be notified about the change/)).toBeVisible();
  });

  it('cancels a published event only with a reason, and shows the repository error', async () => {
    const { ConflictError } = await import('@/data/errors');
    vi.spyOn(repositories.events, 'cancel').mockRejectedValueOnce(
      new ConflictError('eventsDb.errors.invalidTransition'),
    );
    const { user } = renderEdit('ev-ch1-bowling');
    await openActions();
    await user.click(within(await openActions()).getByRole('button', { name: 'Cancel event' }));
    const dialog = await screen.findByRole('alertdialog', { name: 'Cancel this event?' });
    const confirm = within(dialog).getByRole('button', { name: 'Cancel event' });
    expect(confirm).toBeDisabled();
    await user.type(within(dialog).getByRole('textbox', { name: /Reason for cancelling/ }), 'Rain');
    expect(confirm).toBeEnabled();
    await user.click(confirm);
    expect(await within(dialog).findByText(/can't be changed in its current state/)).toBeVisible();
    expect(db.get('events', 'ev-ch1-bowling')?.status).toBe('published');

    await user.click(confirm);
    await waitFor(() => expect(db.get('events', 'ev-ch1-bowling')?.status).toBe('cancelled'));
    expect(db.get('events', 'ev-ch1-bowling')?.cancelledReason).toBe('Rain');
  });

  it('shows a cancelled event read-only, with its reason', async () => {
    renderEdit('ev-ch1-hike-cancelled');
    expect(await screen.findByText('This event has been cancelled')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Save/ })).not.toBeInTheDocument();
    expect(screen.getAllByRole('link', { name: 'Back to the event' })).not.toHaveLength(0);
  });

  it('shows the not-found state for an event the person cannot read', async () => {
    renderEdit('ev-ch2-football');
    expect(await screen.findByText('Page not found')).toBeInTheDocument();
  });

  it('shows the number of people going next to the capacity limit', async () => {
    const { user } = renderEdit('ev-ch1-meeting-next');
    await openActions();
    await user.click(screen.getByRole('radio', { name: 'Limit the number of places' }));
    expect(await screen.findByText(/people are going now|person is going now/)).toBeInTheDocument();
  });

  it('maps the capacity error of the repository to the capacity field', async () => {
    const { user } = renderEdit('ev-ch1-meeting-next');
    await openActions();
    await user.click(screen.getByRole('radio', { name: 'Limit the number of places' }));
    const capacity = await screen.findByLabelText(/Number of places/);
    fireEvent.change(capacity, { target: { value: '1' } });
    await user.click(within(await openActions()).getByRole('button', { name: 'Save changes' }));
    expect(
      await screen.findByText(/can't be lower than the number of members already going/),
    ).toBeInTheDocument();
  });

  it('saves edits of a published event and keeps the page', async () => {
    const { user } = renderEdit('ev-ch1-installation');
    await openActions();
    await user.click(screen.getByRole('radio', { name: 'Limit the number of places' }));
    fireEvent.change(await screen.findByLabelText(/Number of places/), { target: { value: '25' } });
    await user.click(within(await openActions()).getByRole('button', { name: 'Save changes' }));
    expect(await screen.findAllByText('Changes saved.')).not.toHaveLength(0);
    expect(db.get('events', 'ev-ch1-installation')?.capacity).toBe(25);
  });
});

describe('EventEditorPage: Master Councillor', () => {
  it('saves drafts but has no Publish and no Cancel', async () => {
    signInAsUser('u-s01');
    // renderWithProviders signs in a demo persona, so build the session from the stored user instead.
    const create = vi.spyOn(repositories.events, 'create');
    const { user } = renderWithProviders(<EventEditorPage />, {
      route: '/events/new',
      path: '/events/new',
      routes: DESTINATIONS,
      grants: { base: 'active_member', roles: [{ role: 'ch_mc', scope: chapterScope('ch-1') }] },
    });
    await openActions();
    expect(screen.queryByRole('button', { name: 'Publish' })).not.toBeInTheDocument();
    await fill(user, screen.getByRole('textbox', { name: /^Title/ }), EN.title);
    fillSchedule();
    await user.click(within(await openActions()).getByRole('button', { name: 'Save draft' }));
    await screen.findByText(/EDIT PAGE|LIST PAGE|DETAIL PAGE/);
    expect(create).toHaveBeenCalledWith(expect.objectContaining({ publish: false }));
  });
});

describe('EventEditorPage: Bulgarian and accessibility', () => {
  it('renders in Bulgarian', async () => {
    renderCreate({ lang: 'bg' });
    await screen.findByRole('group', { name: 'Действия' });
    expect(
      await screen.findByRole('heading', { level: 1, name: 'Ново събитие' }),
    ).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Запази черновата' })).toBeInTheDocument();
    expect(screen.getByText('Не качвайте снимки на членове.')).toBeInTheDocument();
  });

  it.each(['en', 'bg'] as const)('has no axe violations in %s (create)', async (lang) => {
    const { container } = renderCreate({ lang });
    await screen.findByRole('group', { name: lang === 'en' ? 'Actions' : 'Действия' });
    const violations = await axeViolations(container);
    expect(summarizeViolations(violations)).toEqual([]);
  });

  it.each(['en', 'bg'] as const)('has no axe violations in %s (edit)', async (lang) => {
    const { container } = renderEdit('ev-ch1-installation', { lang });
    await screen.findByRole('group', { name: lang === 'en' ? 'Actions' : 'Действия' });
    const violations = await axeViolations(container);
    expect(summarizeViolations(violations)).toEqual([]);
  });
});

describe('EventEditorPage obligatory-day prefill', () => {
  function renderWithDay(route: string, edit?: string) {
    return renderWithProviders(<EventEditorPage />, {
      route,
      path: edit ? '/events/:eventId/edit' : '/events/new',
      persona: 'chapter_chairman',
    });
  }

  it('prefills category, tag and both languages from ?day=comfort', async () => {
    const { user } = renderWithDay('/events/new?day=comfort');
    expect(await screen.findByRole('textbox', { name: /^Title/ })).toHaveValue('Day of Comfort');
    expect(screen.getByRole('combobox', { name: /Category/ })).toHaveTextContent('Service');
    expect(screen.getByRole('combobox', { name: /obligatory days/ })).toHaveTextContent(
      'Day of Comfort',
    );
    await user.click(screen.getByRole('tab', { name: /^Bulgarian/ }));
    expect(screen.getByRole('textbox', { name: /^Title/ })).toHaveValue('Ден на комфорта');
  });

  it('ignores an unknown day', async () => {
    renderWithDay('/events/new?day=nope');
    expect(await screen.findByRole('textbox', { name: /^Title/ })).toHaveValue('');
  });

  it('ignores the day when editing', async () => {
    const draft = db.list('events').find((e) => e.status === 'draft' && e.chapterId === 'ch-1');
    if (!draft) throw new Error('no seeded draft');
    renderWithDay(`/events/${draft.id}/edit?day=comfort`, draft.id);
    await screen.findByRole('textbox', { name: /^Title/ });
    expect(screen.getByRole('combobox', { name: /obligatory days/ })).not.toHaveTextContent(
      'Day of Comfort',
    );
  });
});
