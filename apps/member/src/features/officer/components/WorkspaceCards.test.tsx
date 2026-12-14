import { describe, expect, it } from 'vitest';

import { chapterScope } from '@/auth';
import { repositories } from '@/data/registry';
import { signInAs } from '@/data/mock/testing';
import { db } from '@/data/store';
import type { DemoPersonaId } from '@/domain';
import { renderWithProviders, screen, waitFor, within } from '@/test';

import { AttendanceGapsCard } from './AttendanceGapsCard';
import { AwaitingReviewCard } from './AwaitingReviewCard';
import { DraftEventsCard } from './DraftEventsCard';
import { HelpdeskQueueCard } from './HelpdeskQueueCard';
import { MyPostsCard } from './MyPostsCard';
import { ResourcesReviewCard } from './ResourcesReviewCard';

const PARENTS_EVENING = 'ev-ch1-past-parents-evening';

function renderCard(ui: React.ReactElement, persona: DemoPersonaId) {
  return renderWithProviders(ui, { persona });
}

async function waitingCount(name: string): Promise<number> {
  const card = await screen.findByRole('region', { name });
  const badge = await within(card).findByText(/^\d+ waiting$/);
  return Number(badge.textContent?.replace(/\D/g, ''));
}

describe('AttendanceGapsCard', () => {
  it('lists the gap and drops it after attendance is recorded', async () => {
    const { queryClient } = renderCard(<AttendanceGapsCard />, 'chapter_secretary');
    expect(await waitingCount('Attendance to record')).toBe(1);
    const link = screen.getByRole('link', { name: /Parents.*evening.*not recorded/ });
    expect(link).toHaveAttribute('href', `/events/${PARENTS_EVENING}/attendance`);

    const sheet = await repositories.events.listAttendance(PARENTS_EVENING);
    await repositories.events.recordAttendance(
      PARENTS_EVENING,
      sheet.map((entry) => ({ userId: entry.person.id, status: 'absent' as const })),
    );
    await queryClient.invalidateQueries();
    await waitFor(() => expect(screen.queryByText(/^\d+ waiting$/)).not.toBeInTheDocument());
    expect(screen.getByText('Nothing waiting')).toBeInTheDocument();
  });
});

describe('DraftEventsCard', () => {
  it('shows the publish candidates to the Chairman and drops one when published', async () => {
    const { queryClient } = renderCard(<DraftEventsCard />, 'chapter_chairman');
    expect(await waitingCount('Draft events to publish')).toBe(1);
    expect(
      screen.getByRole('link', { name: /Christmas charity bazaar.*Ready to publish/ }),
    ).toHaveAttribute('href', '/events/ev-ch1-draft-bazaar/edit');

    const draft = db.get('events', 'ev-ch1-draft-bazaar');
    if (!draft) throw new Error('seed missing');
    db.upsert('events', { ...draft, status: 'published' });
    await queryClient.invalidateQueries();
    await waitFor(() => expect(screen.queryByText(/^\d+ waiting$/)).not.toBeInTheDocument());
  });

  it('shows my drafts to a manager without event.approve', async () => {
    renderWithProviders(<DraftEventsCard />, {
      grants: { base: 'active_member', roles: [{ role: 'ch_mc', scope: chapterScope('ch-1') }] },
    });
    expect(await waitingCount('My draft events')).toBe(1);
    expect(
      screen.getByRole('link', { name: /Christmas charity bazaar.*Draft/ }),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole('region', { name: 'Draft events to publish' }),
    ).not.toBeInTheDocument();
  });
});

describe('ResourcesReviewCard', () => {
  it('lists only resources the viewer can manage', async () => {
    renderCard(<ResourcesReviewCard />, 'chapter_secretary');
    expect(await waitingCount('Documents needing review')).toBe(1);
    expect(screen.queryByText('Officer handbook')).not.toBeInTheDocument();
  });

  it('lists both documents for the administrator', async () => {
    renderCard(<ResourcesReviewCard />, 'sysadmin');
    expect(await waitingCount('Documents needing review')).toBe(2);
  });
});

describe('AwaitingReviewCard and MyPostsCard', () => {
  it('moves a submitted post from the Secretary to the Chairman and back out of the queue', async () => {
    const reviewer = renderCard(<AwaitingReviewCard />, 'chapter_chairman');
    expect(await waitingCount('Awaiting my review')).toBe(3);
    await repositories.posts.publish('ann-ch1-submitted-comfort');
    await reviewer.queryClient.invalidateQueries();
    await waitFor(async () => expect(await waitingCount('Awaiting my review')).toBe(2));
  });

  it('shows the Secretary three posts, the returned one first', async () => {
    renderCard(<MyPostsCard />, 'chapter_secretary');
    expect(await waitingCount('My posts')).toBe(3);
    const links = within(screen.getByRole('region', { name: 'My posts' })).getAllByRole('link');
    expect(links[0]).toHaveAccessibleName(/Bowling night for members.*Returned for changes/);
  });
});

describe('HelpdeskQueueCard', () => {
  it('counts open tickets and shows the answered ones, and changes when a ticket is answered', async () => {
    signInAs('national_coordinator');
    const view = renderCard(<HelpdeskQueueCard />, 'national_coordinator');
    expect(await waitingCount('Helpdesk')).toBe(2);
    expect(screen.getByText('1 answered ticket')).toBeInTheDocument();

    await repositories.helpdesk.reply('tk-parent-link', { body: 'We have linked the account.' });
    await view.queryClient.invalidateQueries();
    await waitFor(async () => expect(await waitingCount('Helpdesk')).toBe(1));
    expect(screen.getByText('2 answered tickets')).toBeInTheDocument();
  });
});
