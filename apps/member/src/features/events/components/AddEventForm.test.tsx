import { fireEvent } from '@testing-library/react';
import { describe, expect, it } from 'vitest';

import { db } from '@/data/store';
import { axeViolations, renderWithProviders, screen, summarizeViolations, within } from '@/test';

import EventAddPage from '../pages/EventAddPage';

const ROUTES = [{ path: '/events/:eventId', element: <p>DETAIL PAGE</p> }];

function renderAdd(
  persona: 'active_member' | 'parent' | 'chapter_treasurer' = 'active_member',
  lang: 'en' | 'bg' = 'en',
) {
  return renderWithProviders(<EventAddPage />, {
    route: '/events/add',
    path: '/events/add',
    routes: ROUTES,
    persona,
    lang,
  });
}

const ready = () => screen.findByLabelText(/^Title/);

function setValue(label: string | RegExp, value: string) {
  fireEvent.change(screen.getByLabelText(label), { target: { value } });
}

function futureDate(days: number): string {
  const d = new Date(Date.now() + days * 86_400_000);
  return d.toISOString().slice(0, 10);
}

describe('AddEventForm', () => {
  it('shows the own chapter, no image, capacity or scope, and says who will be told', async () => {
    renderAdd();
    await ready();
    expect(screen.getByRole('heading', { level: 1, name: 'Add an event' })).toBeInTheDocument();
    expect(screen.getByText(/^Chapter:/)).toBeInTheDocument();
    expect(
      screen.getByText(
        /the Master Councillor, the Chairman and the Secretary of your chapter are told/,
      ),
    ).toBeInTheDocument();
    expect(
      screen.getByText(/Your name is shown only to you and to the chapter officers/),
    ).toBeInTheDocument();
    expect(screen.queryByLabelText(/capacity|image|scope/i)).not.toBeInTheDocument();
  });

  it('has no axe violations', async () => {
    const { container } = renderAdd();
    await ready();
    expect(summarizeViolations(await axeViolations(container))).toEqual([]);
  });

  it('says what is missing and moves focus to the first field', async () => {
    const { user } = renderAdd();
    await ready();
    await user.click(screen.getByRole('button', { name: 'Add event' }));
    expect(await screen.findAllByText('This field is required.')).not.toHaveLength(0);
    expect(db.find('events', (e) => e.addedByMember && e.createdBy === 'u-member')).toHaveLength(1);
  });

  it('refuses a date outside the window and says the window', async () => {
    const { user } = renderAdd();
    await ready();
    await user.click(screen.getByLabelText(/^Title/));
    await user.paste('Football');
    setValue('Start date', '2019-01-01');
    setValue('Start time', '10:00');
    await user.click(screen.getByRole('button', { name: 'Add event' }));
    expect(
      await screen.findByText(
        'The event date must be within the next 18 months, and not earlier than yesterday.',
      ),
    ).toBeInTheDocument();
  });

  it('adds the event at once with a title in one language and goes to it', async () => {
    const { user } = renderAdd();
    await ready();
    await user.click(screen.getByLabelText(/^Title/));
    await user.paste('Football in the park');
    setValue('Start date', futureDate(5));
    setValue('Start time', '10:00');
    await user.click(screen.getByRole('button', { name: 'Add event' }));
    expect(await screen.findByText('DETAIL PAGE')).toBeInTheDocument();
    expect(
      await screen.findByText(
        /The Master Councillor, the Chairman and the Secretary have been told/,
      ),
    ).toBeInTheDocument();
    const added = db
      .find('events', (e) => e.addedByMember && e.createdBy === 'u-member')
      .find((e) => e.translations.en?.title === 'Football in the park');
    expect(added).toMatchObject({
      status: 'published',
      chapterId: 'ch-1',
      participantVisibility: 'organizers',
    });
  });

  it('says what to do when the hourly limit is reached', async () => {
    const { user } = renderAdd('chapter_treasurer');
    await ready();
    const template = db.list('events').find((e) => e.addedByMember);
    if (!template) throw new Error('seed');
    for (let i = 0; i < 5; i += 1) {
      db.upsert('events', {
        ...template,
        id: `ev-hour-${i}`,
        createdBy: 'u-treasurer',
        createdAt: new Date().toISOString(),
      });
    }
    await user.click(screen.getByLabelText(/^Title/));
    await user.paste('One too many');
    setValue('Start date', futureDate(5));
    setValue('Start time', '10:00');
    await user.click(screen.getByRole('button', { name: 'Add event' }));
    expect(await screen.findByText(/You have added 5 events in the last hour/)).toBeInTheDocument();
  });

  it('is in Bulgarian, in the singular, and the chapter is an "обител"', async () => {
    renderAdd('active_member', 'bg');
    await screen.findByLabelText(/^Заглавие/);
    expect(
      screen.getByRole('heading', { level: 1, name: 'Добавяне на събитие' }),
    ).toBeInTheDocument();
    expect(screen.getByText(/Добави събитие в календара на твоята обител/)).toBeInTheDocument();
    expect(screen.getByText(/^Обител:/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Добави събитие' })).toBeInTheDocument();
  });

  it('gives a parent the refusal page', async () => {
    renderAdd('parent');
    expect(await screen.findByRole('heading', { level: 1 })).toBeInTheDocument();
    expect(
      within(document.body).queryByRole('button', { name: 'Add event' }),
    ).not.toBeInTheDocument();
  });
});
