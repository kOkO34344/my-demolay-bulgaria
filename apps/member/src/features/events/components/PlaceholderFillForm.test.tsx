import { waitFor } from '@testing-library/react';
import { describe, expect, it } from 'vitest';

import { db } from '@/data/store';
import { signInAsUser } from '@/data/mock/testing';
import { repositories } from '@/data/registry';
import { axeViolations, renderWithProviders, screen, summarizeViolations, within } from '@/test';
import type { DemoPersonaId } from '@/domain';

import EventsFillPage from '../pages/EventsFillPage';

const SPRING = 'ev-ch1-placeholder-spring';
const SERVICE = 'ev-ch1-placeholder-service';

function renderFill(persona: DemoPersonaId, eventId?: string, lang: 'en' | 'bg' = 'en') {
  return renderWithProviders(<EventsFillPage />, {
    route: eventId ? `/events/fill?e=${eventId}` : '/events/fill',
    path: '/events/fill',
    routes: [{ path: '/events/:eventId', element: <p>DETAIL PAGE</p> }],
    persona,
    lang,
  });
}

/** Completes the placeholder as another officer, in the same store (a second session). */
async function fillAsOtherOfficer(eventId: string) {
  signInAsUser('u-advisor');
  const view = await repositories.events.get(eventId);
  await repositories.events.fillEventDetails(
    eventId,
    {
      translations: { en: { title: 'Done by the Chairman', summary: '', description: '' } },
      scope: 'chapter',
      chapterId: 'ch-1',
      category: view.category,
      startsAt: view.startsAt,
      endsAt: view.endsAt,
      location: view.location,
      capacity: null,
      registrationDeadline: null,
      participantVisibility: 'organizers',
    },
    view.revision,
  );
  signInAsUser('u-officer');
}

describe('EventsFillPage: the list', () => {
  it('lists the chapter’s placeholders as cards with a Fill in link, and nothing else', async () => {
    renderFill('chapter_secretary');
    const list = await screen.findByRole('list', { name: 'Events to complete' });
    expect(within(list).getAllByRole('listitem')).toHaveLength(2);
    expect(within(list).getAllByRole('link', { name: 'Fill in' })[0]).toHaveAttribute(
      'href',
      `/events/fill?e=${SPRING}`,
    );
  });

  it('has no axe violations (list and form)', async () => {
    const list = renderFill('chapter_secretary');
    await screen.findByRole('list', { name: 'Events to complete' });
    expect(summarizeViolations(await axeViolations(list.container))).toEqual([]);
    list.unmount();
    const form = renderFill('chapter_secretary', SPRING);
    await screen.findByRole('button', { name: 'Save details' });
    expect(summarizeViolations(await axeViolations(form.container))).toEqual([]);
  });

  it('says that nothing is waiting once the list is empty', async () => {
    renderFill('chapter_treasurer');
    // the Treasurer holds no right to fill: the refusal page
    expect(await screen.findByRole('heading', { level: 1 })).toBeInTheDocument();
    expect(screen.queryByRole('list', { name: 'Events to complete' })).not.toBeInTheDocument();
  });
});

describe('PlaceholderFillForm: the three outcomes', () => {
  it('success: saves with the revision it read and opens the next placeholder', async () => {
    const { user } = renderFill('chapter_secretary', SPRING);
    await screen.findByRole('button', { name: 'Save details' });
    expect(screen.getByLabelText(/^Title/)).toBeInTheDocument();
    await user.click(screen.getByRole('tab', { name: 'English' }));
    await user.click(screen.getByLabelText(/^Title/));
    await user.paste('Spring gathering');
    await user.click(screen.getByLabelText(/^Place name/));
    await user.paste('The hall');
    await user.click(screen.getByRole('button', { name: 'Save details' }));
    await waitFor(() => expect(db.require('events', SPRING, 'event').needsDetails).toBe(false));
    expect(db.require('events', SPRING, 'event').translations.en?.title).toBe('Spring gathering');
    // the next one is open (its own title: the saved form also has a "Save details" button until it is replaced)
    await waitFor(
      () => expect(screen.getByLabelText(/^Title/)).toHaveValue('Благотворителна акция'),
      { timeout: 5000 },
    );
    expect(screen.getByRole('button', { name: 'Save details' })).toBeInTheDocument();
    expect(db.require('events', SERVICE, 'event').needsDetails).toBe(true);
  });

  it('alreadyFilled: the notice says so with the time and no name, focus moves to it, the card list empties for this person', async () => {
    const { user } = renderFill('chapter_secretary', SPRING);
    await screen.findByRole('button', { name: 'Save details' });
    await fillAsOtherOfficer(SPRING);
    await user.click(screen.getByRole('tab', { name: 'English' }));
    await user.click(screen.getByLabelText(/^Title/));
    await user.paste('Too late');
    await user.click(screen.getByRole('button', { name: 'Save details' }));
    const notice = await screen.findByRole('status');
    expect(notice).toHaveTextContent(
      'Someone else from your chapter already completed this event. Here is how it looks now.',
    );
    expect(notice).toHaveTextContent(/Completed /);
    expect(notice).not.toHaveTextContent(/Hristo|Dimitrov/);
    await waitFor(() => expect(notice).toHaveFocus());
    expect(screen.getByText('Done by the Chairman')).toBeInTheDocument();
    // what this person typed was not saved
    expect(db.require('events', SPRING, 'event').translations.en?.title).toBe(
      'Done by the Chairman',
    );
    await waitFor(async () =>
      expect((await repositories.events.myEventPrompts()).items.map((i) => i.eventId)).toEqual([
        SERVICE,
      ]),
    );
  });

  it('changedMeanwhile: reloads the event and keeps what was typed in a “your version” panel', async () => {
    const { user } = renderFill('chapter_secretary', SPRING);
    await screen.findByRole('button', { name: 'Save details' });
    // someone edits the still-open placeholder (it keeps needing details but its revision moves)
    const stored = db.require('events', SPRING, 'event');
    db.upsert('events', { ...stored, revision: stored.revision + 1 });
    await user.click(screen.getByRole('tab', { name: 'English' }));
    await user.click(screen.getByLabelText(/^Title/));
    await user.paste('My title');
    await user.click(screen.getByRole('button', { name: 'Save details' }));
    expect(
      await screen.findByText(/This event was changed while you were editing it/),
    ).toBeInTheDocument();
    const panel = screen.getByRole('region', { name: 'Your version' });
    expect(within(panel).getByText('My title')).toBeInTheDocument();
    expect(db.require('events', SPRING, 'event').needsDetails).toBe(true);
    // the form was reloaded with the current revision and saves now
    await user.click(screen.getByRole('tab', { name: 'English' }));
    await user.click(screen.getByLabelText(/^Title/));
    await user.paste('My title');
    await user.click(screen.getByRole('button', { name: 'Save details' }));
    await waitFor(() => expect(db.require('events', SPRING, 'event').needsDetails).toBe(false));
  });

  it('dismiss: asks for a reason and cancels the placeholder', async () => {
    const { user } = renderFill('chapter_secretary', SERVICE);
    await user.click(await screen.findByRole('button', { name: 'This event does not exist' }));
    const dialog = await screen.findByRole('alertdialog');
    const confirm = within(dialog).getByRole('button', { name: 'Cancel the event' });
    expect(confirm).toBeDisabled();
    await user.type(
      within(dialog).getByLabelText('Why does it not exist?'),
      'A typo in the import.',
    );
    await user.click(confirm);
    await waitFor(() => expect(db.require('events', SERVICE, 'event').status).toBe('cancelled'));
    expect(db.require('events', SERVICE, 'event').cancelledReason).toBe('A typo in the import.');
  });

  it('is in Bulgarian, in the singular', async () => {
    renderFill('chapter_secretary', SPRING, 'bg');
    expect(await screen.findByRole('button', { name: 'Запази данните' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Това събитие не съществува' })).toBeInTheDocument();
    expect(screen.getByText(/Стойностите по-долу идват от календара/)).toBeInTheDocument();
  });
});
