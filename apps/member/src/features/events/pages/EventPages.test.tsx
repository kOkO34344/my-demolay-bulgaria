import { describe, expect, it, vi } from 'vitest';

import { DEMO_USER_IDS } from '@/data/mock/seed/demoAccounts';
import { db } from '@/data/store';
import { axeViolations, renderWithProviders, screen, summarizeViolations, within } from '@/test';

import EventDetailPage from './EventDetailPage';
import EventsPage from './EventsPage';

const MEMBER = DEMO_USER_IDS.active_member;

function renderDetail(eventId: string, persona: 'active_member' | 'parent' = 'active_member') {
  return renderWithProviders(<EventDetailPage />, {
    route: `/events/${eventId}`,
    path: '/events/:eventId',
    persona,
  });
}

function myRsvp(eventId: string) {
  return db.find('rsvps', (r) => r.eventId === eventId && r.userId === MEMBER)[0]?.status ?? null;
}

describe('EventsPage', () => {
  it('lists upcoming events under month headings, soonest first', async () => {
    renderWithProviders(<EventsPage />, { route: '/events', path: '/events' });
    await screen.findByRole('link', { name: 'Exam study session' });
    const monthHeadings = screen
      .getAllByRole('heading', { level: 2 })
      .filter((h) => /\d{4}/.test(h.textContent ?? ''));
    expect(monthHeadings.length).toBeGreaterThan(0);
    const study = screen.getByRole('link', { name: 'Exam study session' });
    const meeting = screen.getByRole('link', { name: 'Working meeting: public speaking' });
    expect(study.compareDocumentPosition(meeting) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    const hike = screen.getByRole('link', { name: 'Hiking day on Vitosha' }).closest('article');
    expect(within(hike as HTMLElement).getByText('Cancelled')).toBeInTheDocument();
    const bowling = screen.getByRole('link', { name: 'Bowling night' }).closest('article');
    expect(within(bowling as HTMLElement).getByText('Full')).toBeInTheDocument();
  });

  it('shows past events on the Past tab', async () => {
    const { user } = renderWithProviders(<EventsPage />, { route: '/events', path: '/events' });
    await screen.findByRole('link', { name: 'Exam study session' });
    await user.click(screen.getByRole('radio', { name: 'Past' }));
    expect(await screen.findByRole('radio', { name: 'Past' })).toHaveAttribute('data-state', 'on');
    await vi.waitFor(() =>
      expect(screen.queryByRole('link', { name: 'Exam study session' })).not.toBeInTheDocument(),
    );
  });

  it('shows chapter planners what their members said, as totals', async () => {
    const { user } = renderWithProviders(<EventsPage />, {
      route: '/events',
      path: '/events',
      persona: 'chapter_chairman',
    });
    const summary = await screen.findByText('Your audience: Sveta Sofia Chapter');
    expect(
      screen.getByText(/of \d+ members answered the onboarding questions/),
    ).toBeInTheDocument();
    await user.click(summary);
    expect(screen.getByRole('heading', { level: 3, name: 'Top interests' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { level: 3, name: 'Age bands' })).toBeInTheDocument();
  });

  it('shows no audience panel to members who do not plan events', async () => {
    renderWithProviders(<EventsPage />, { route: '/events', path: '/events' });
    await screen.findByRole('link', { name: 'Exam study session' });
    expect(screen.queryByText(/Your audience/)).not.toBeInTheDocument();
  });

  it('has no axe violations', async () => {
    const { container } = renderWithProviders(<EventsPage />, {
      route: '/events',
      path: '/events',
    });
    await screen.findByRole('link', { name: 'Exam study session' });
    expect(summarizeViolations(await axeViolations(container))).toEqual([]);
  });
});

describe('EventDetailPage', () => {
  it('changes the reply and confirms it', async () => {
    expect(myRsvp('ev-ch1-meeting-next')).toBe('going');
    const { user } = renderDetail('ev-ch1-meeting-next');
    const going = await screen.findByRole('button', { name: 'Going' });
    expect(going).toHaveAttribute('aria-pressed', 'true');
    await user.click(screen.getByRole('button', { name: 'Maybe' }));
    expect(await screen.findByText('Reply saved: Maybe')).toBeInTheDocument();
    expect(myRsvp('ev-ch1-meeting-next')).toBe('maybe');
    expect(screen.getByRole('button', { name: 'Maybe' })).toHaveAttribute('aria-pressed', 'true');
  });

  it('lists who is coming when the event shares participants', async () => {
    renderDetail('ev-ch1-meeting-next');
    expect(
      await screen.findByRole('heading', { level: 2, name: 'Who is coming' }),
    ).toBeInTheDocument();
  });

  it('disables "Going" on a full event and explains why', async () => {
    renderDetail('ev-ch1-bowling');
    expect(await screen.findByRole('button', { name: 'Going' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Maybe' })).toBeEnabled();
    expect(screen.getByText(/This event is full/)).toBeInTheDocument();
  });

  it('replaces the buttons with the reason once registration has closed', async () => {
    renderDetail('ev-ch1-study-session');
    expect(await screen.findByText('Registration for this event has closed.')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Going' })).not.toBeInTheDocument();
  });

  it('shows the cancellation and no reply or calendar actions', async () => {
    renderDetail('ev-ch1-hike-cancelled');
    expect(await screen.findByText('This event has been cancelled')).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'Will you attend?' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Add to calendar' })).not.toBeInTheDocument();
  });

  it('gives parents the event without a reply panel', async () => {
    renderDetail('ev-ch1-meeting-next', 'parent');
    expect(
      await screen.findByRole('heading', { level: 1, name: 'Working meeting: public speaking' }),
    ).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'Will you attend?' })).not.toBeInTheDocument();
  });

  it('has no axe violations', async () => {
    const { container } = renderDetail('ev-ch1-meeting-next');
    await screen.findByRole('heading', { level: 2, name: 'Who is coming' });
    expect(summarizeViolations(await axeViolations(container))).toEqual([]);
  });
});

describe('EventsPage obligatory days panel', () => {
  it('shows the panel on the Upcoming tab only', async () => {
    const { user } = renderWithProviders(<EventsPage />, { route: '/events', path: '/events' });
    await screen.findByRole('link', { name: 'Exam study session' });
    expect(screen.getByRole('button', { name: 'The seven obligatory days' })).toHaveAttribute(
      'aria-expanded',
      'false',
    );
    await user.click(screen.getByRole('radio', { name: 'Past' }));
    await vi.waitFor(() =>
      expect(
        screen.queryByRole('button', { name: 'The seven obligatory days' }),
      ).not.toBeInTheDocument(),
    );
  });
});

describe('past events with photos (demo data)', () => {
  it('groups the Past tab by year, newest first, with the cover count on cards', async () => {
    const { user } = renderWithProviders(<EventsPage />, { route: '/events', path: '/events' });
    await screen.findByRole('link', { name: 'Exam study session' });
    await user.click(screen.getByRole('radio', { name: 'Past' }));
    const founders = await screen.findByRole('link', { name: 'Founders’ Day gathering' });
    const years = screen
      .getAllByRole('heading', { level: 2 })
      .map((h) => h.textContent ?? '')
      .filter((text) => /^\d{4}$/.test(text));
    expect(years).toEqual([...years].sort().reverse());
    expect(years).toContain('2026');
    expect(years).toContain('2021');
    expect(
      within(founders.closest('article') as HTMLElement).getByText('3 photos'),
    ).toBeInTheDocument();
  });

  it('shows month and year with the approximate-date note for an assumed day', async () => {
    const { user } = renderWithProviders(<EventsPage />, { route: '/events', path: '/events' });
    await screen.findByRole('link', { name: 'Exam study session' });
    await user.click(screen.getByRole('radio', { name: 'Past' }));
    const card = (await screen.findByRole('link', { name: 'December chapter evening' })).closest(
      'article',
    ) as HTMLElement;
    expect(card).toHaveTextContent('December 2023 · Approximate date');
    expect(within(card).queryByText(/\d{2}:\d{2}/)).not.toBeInTheDocument();
  });

  it('shows the gallery and the approximate-date note on the detail page', async () => {
    const { container } = renderDetail('ev-past-2021-leadership');
    expect(
      await screen.findByRole('heading', { name: 'Spring leadership weekend' }),
    ).toBeInTheDocument();
    expect(screen.getByText('Approximate date: only the month is known.')).toBeInTheDocument();
    expect(screen.getByText('March 2021')).toBeInTheDocument();
    expect(screen.getAllByRole('button', { name: /^Open photo \d of 4$/ })).toHaveLength(4);
    expect(screen.queryByRole('button', { name: 'Add to calendar' })).not.toBeInTheDocument();
    expect(summarizeViolations(await axeViolations(container))).toEqual([]);
  });

  it('shows no gallery for an event without photos', async () => {
    const event = db.find('events', (e) => e.id === 'ev-past-2021-installation')[0];
    db.upsert('events', { ...event!, photos: [], photoCount: 0 });
    renderDetail('ev-past-2021-installation');
    await screen.findByRole('heading', { name: 'Installation of officers' });
    expect(screen.queryByRole('heading', { name: 'Photos' })).not.toBeInTheDocument();
  });
});

describe('EventsPage chapter filter', () => {
  it('filters the Past tab by chapter and by national events, and reads the chapter from the URL', async () => {
    const { user } = renderWithProviders(<EventsPage />, {
      route: '/events?tab=past',
      path: '/events',
    });
    await screen.findByRole('link', { name: 'Park clean-up morning' });
    expect(screen.getByRole('link', { name: 'Founders’ Day gathering' })).toBeInTheDocument();
    const select = screen.getByRole('combobox', { name: 'Chapter' });
    await vi.waitFor(() => expect(select).toBeEnabled());
    await user.click(select);
    expect(screen.getByRole('option', { name: 'All chapters' })).toBeInTheDocument();
    expect(screen.getByRole('option', { name: 'National' })).toBeInTheDocument();
    await user.click(screen.getByRole('option', { name: 'Sveta Sofia Chapter' }));
    await vi.waitFor(() =>
      expect(
        screen.queryByRole('link', { name: 'Founders’ Day gathering' }),
      ).not.toBeInTheDocument(),
    );
    expect(screen.getByRole('link', { name: 'Park clean-up morning' })).toBeInTheDocument();
    await user.click(screen.getByRole('combobox', { name: 'Chapter' }));
    await user.click(screen.getByRole('option', { name: 'National' }));
    await vi.waitFor(() =>
      expect(screen.queryByRole('link', { name: 'Park clean-up morning' })).not.toBeInTheDocument(),
    );
    expect(screen.getByRole('link', { name: 'Youth leadership conference' })).toBeInTheDocument();
  });

  it('applies a chapter from the URL to the Upcoming tab', async () => {
    renderWithProviders(<EventsPage />, { route: '/events?chapter=national', path: '/events' });
    expect(await screen.findByRole('combobox', { name: 'Chapter' })).toHaveTextContent('National');
    await screen.findAllByRole('link');
    expect(screen.queryByRole('link', { name: 'Exam study session' })).not.toBeInTheDocument();
  });
});
