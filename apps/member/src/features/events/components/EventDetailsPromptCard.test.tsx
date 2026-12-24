import { describe, expect, it } from 'vitest';

import { signInAsUser } from '@/data/mock/testing';
import { repositories } from '@/data/registry';
import { axeViolations, renderWithProviders, screen, summarizeViolations, within } from '@/test';
import type { DemoPersonaId } from '@/domain';

import { EventDetailsPromptCard } from './EventDetailsPromptCard';

function renderCard(persona: DemoPersonaId, lang: 'en' | 'bg' = 'en') {
  return renderWithProviders(<EventDetailsPromptCard />, { route: '/', path: '/', persona, lang });
}

describe('EventDetailsPromptCard', () => {
  it('shows the count and the next events to the Secretary, with Fill in and Later', async () => {
    renderCard('chapter_secretary');
    expect(
      await screen.findByRole('heading', {
        level: 2,
        name: 'Your chapter has 2 events to complete',
      }),
    ).toBeInTheDocument();
    const list = screen.getByRole('list', { name: 'Next events' });
    expect(within(list).getAllByRole('listitem')).toHaveLength(2);
    expect(within(list).getByText('Пролетна среща на обителта')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Fill in' })).toHaveAttribute(
      'href',
      '/events/fill?e=ev-ch1-placeholder-spring',
    );
    expect(screen.getByRole('button', { name: 'Later' })).toBeInTheDocument();
  });

  it('has no axe violations', async () => {
    const { container } = renderCard('chapter_chairman');
    await screen.findByRole('heading', { level: 2 });
    expect(summarizeViolations(await axeViolations(container))).toEqual([]);
  });

  it('renders nothing for everyone who may not complete placeholders', async () => {
    for (const persona of ['active_member', 'parent', 'chapter_treasurer'] as const) {
      const { unmount } = renderCard(persona);
      await new Promise((resolve) => setTimeout(resolve, 50));
      expect(screen.queryByRole('heading', { level: 2 })).not.toBeInTheDocument();
      unmount();
    }
  });

  it('hides for the session on Later, for this person only', async () => {
    const { user, unmount } = renderCard('chapter_secretary');
    await screen.findByRole('button', { name: 'Later' });
    await user.click(screen.getByRole('button', { name: 'Later' }));
    expect(screen.queryByRole('heading', { level: 2 })).not.toBeInTheDocument();
    unmount();
    const again = renderCard('chapter_secretary');
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(screen.queryByRole('heading', { level: 2 })).not.toBeInTheDocument();
    again.unmount();
    // another person on the same tab still sees it
    renderCard('chapter_chairman');
    expect(await screen.findByRole('heading', { level: 2 })).toBeInTheDocument();
  });

  it('disappears for the others once the last placeholder of the chapter is filled', async () => {
    signInAsUser('u-officer');
    for (const id of ['ev-ch1-placeholder-spring', 'ev-ch1-placeholder-service']) {
      const view = await repositories.events.get(id);
      await repositories.events.fillEventDetails(
        id,
        {
          translations: { bg: { title: 'Готово', summary: '', description: '' } },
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
    }
    renderCard('chapter_chairman');
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(screen.queryByRole('heading', { level: 2 })).not.toBeInTheDocument();
  });

  it('speaks to the person in Bulgarian, in the singular', async () => {
    renderCard('chapter_secretary', 'bg');
    expect(
      await screen.findByRole('heading', {
        level: 2,
        name: 'Твоята обител има 2 събития за попълване',
      }),
    ).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Попълни' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'По-късно' })).toBeInTheDocument();
  });
});
