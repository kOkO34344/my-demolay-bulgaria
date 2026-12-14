import { describe, expect, it, vi } from 'vitest';

import { chapterScope } from '@/auth';
import { ValidationError } from '@/data/errors';
import { repositories } from '@/data/registry';
import { auditEntries, type signInAsCustom } from '@/data/mock/testing';
import { db } from '@/data/store';
import type { DemoPersonaId } from '@/domain';
import {
  axeViolations,
  renderWithProviders,
  screen,
  summarizeViolations,
  waitFor,
  within,
} from '@/test';

import EventAttendancePage from './EventAttendancePage';

const PARENTS_EVENING = 'ev-ch1-past-parents-evening';

function renderSheet(
  eventId: string,
  persona: DemoPersonaId | null,
  options: {
    lang?: 'en' | 'bg';
    search?: string;
    grants?: Parameters<typeof signInAsCustom>[0];
  } = {},
) {
  const { lang = 'en', search = '', grants } = options;
  return renderWithProviders(<EventAttendancePage />, {
    route: `/events/${eventId}/attendance${search}`,
    path: '/events/:eventId/attendance',
    ...(grants ? { grants } : { persona: persona ?? 'active_member' }),
    lang,
  });
}

async function sheetReady() {
  return screen.findByRole('list', { name: 'Attendance sheet' });
}

describe('EventAttendancePage: recording', () => {
  it('lets the Secretary mark going people present, the rest absent, and save only the changes', async () => {
    const { user } = renderSheet(PARENTS_EVENING, 'chapter_secretary');
    const list = await sheetReady();
    expect(within(list).getAllByRole('listitem')).toHaveLength(14);
    expect(screen.getByRole('status', { name: 'Attendance summary' })).toHaveTextContent(
      'Not yet marked14',
    );

    await user.click(
      screen.getByRole('button', { name: 'Mark everyone who replied going as present' }),
    );
    const present = screen.getByTestId('summary-present').textContent;
    expect(Number(present?.replace(/\D/g, ''))).toBeGreaterThan(0);

    // Filter by name; the absent bulk action still marks hidden rows.
    await user.type(screen.getByRole('searchbox', { name: 'Filter people by name' }), 'zzzz');
    expect(await screen.findByText('No one on the sheet matches that name.')).toBeInTheDocument();
    await user.click(
      screen.getByRole('button', { name: 'Mark everyone not yet marked as absent' }),
    );
    expect(screen.getByText(/people marked absent\.|person marked absent\./)).toBeInTheDocument();
    expect(screen.getByTestId('summary-unmarked')).toHaveTextContent('0');
    expect(
      screen.getByRole('button', { name: 'Mark everyone not yet marked as absent' }),
    ).toBeDisabled();

    await user.click(screen.getByRole('button', { name: 'Save attendance (14 changes)' }));
    expect(await screen.findByText('Attendance saved for 14 people')).toBeInTheDocument();
    const entry = auditEntries('attendance.recorded', PARENTS_EVENING)[0];
    expect(entry?.metadata).toMatchObject({ count: 14 });
    expect(JSON.stringify(entry?.metadata)).not.toMatch(/u-/);
    expect(screen.getByRole('button', { name: 'Save attendance' })).toBeDisabled();
  });

  it('marks one person by hand and saves only that row', async () => {
    const { user } = renderSheet(PARENTS_EVENING, 'chapter_secretary');
    const list = await sheetReady();
    const first = within(list).getAllByRole('listitem')[0]!;
    const group = within(first).getByRole('radiogroup');
    await user.click(within(group).getByRole('radio', { name: 'Excused' }));
    await user.click(screen.getByRole('button', { name: 'Save attendance (1 change)' }));
    expect(await screen.findByText('Attendance saved for 1 person')).toBeInTheDocument();
    expect(auditEntries('attendance.recorded', PARENTS_EVENING)[0]?.metadata).toMatchObject({
      count: 1,
      excused: 1,
    });
  });

  it('discards unsaved changes', async () => {
    const { user } = renderSheet(PARENTS_EVENING, 'chapter_secretary');
    await sheetReady();
    await user.click(
      screen.getByRole('button', { name: 'Mark everyone not yet marked as absent' }),
    );
    await user.click(screen.getByRole('button', { name: 'Discard changes' }));
    expect(screen.getByTestId('summary-unmarked')).toHaveTextContent('14');
    expect(screen.getByRole('button', { name: 'Save attendance' })).toBeDisabled();
  });

  it('filters by name and announces the count', async () => {
    const { user } = renderSheet(PARENTS_EVENING, 'chapter_secretary', { search: '?q=' });
    await sheetReady();
    const all = screen.getAllByRole('radiogroup').length;
    const firstName = screen
      .getAllByRole('radiogroup')[0]!
      .getAttribute('aria-label')!
      .replace('Attendance: ', '');
    await user.type(screen.getByRole('searchbox', { name: 'Filter people by name' }), firstName);
    await waitFor(() => expect(screen.getAllByRole('radiogroup').length).toBeLessThan(all));
    expect(screen.getByText(/person shown|people shown/)).toBeInTheDocument();
  });

  it('refetches and keeps the drafts when the list changed (attendanceNotEligible)', async () => {
    const { user } = renderSheet(PARENTS_EVENING, 'chapter_secretary');
    await sheetReady();
    const spy = vi
      .spyOn(repositories.events, 'recordAttendance')
      .mockRejectedValueOnce(
        new ValidationError(
          { records: 'messages.errors.attendanceNotEligible' },
          'messages.errors.attendanceNotEligible',
        ),
      );
    await user.click(
      screen.getByRole('button', { name: 'Mark everyone not yet marked as absent' }),
    );
    await user.click(screen.getByRole('button', { name: 'Save attendance (14 changes)' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('The list of people changed');
    expect(screen.getByRole('button', { name: 'Save attendance (14 changes)' })).toBeEnabled();
    spy.mockRestore();
  });

  it('shows no avatar, e-mail or contact data', async () => {
    renderSheet(PARENTS_EVENING, 'chapter_secretary');
    const list = await sheetReady();
    expect(list.querySelector('img, [data-slot="avatar"]')).toBeNull();
    expect(list.textContent).not.toContain('@');
  });
});

describe('EventAttendancePage: read-only and denied', () => {
  it('is read-only for an upcoming event', async () => {
    renderSheet('ev-ch1-meeting-next', 'chapter_secretary');
    expect(
      await screen.findByText('Attendance can be recorded after the event starts.'),
    ).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Save attendance/ })).not.toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: 'Mark everyone not yet marked as absent' }),
    ).not.toBeInTheDocument();
    for (const radio of await screen.findAllByRole('radio')) expect(radio).toBeDisabled();
  });

  it('is read-only for a cancelled event', async () => {
    renderSheet('ev-ch1-hike-cancelled', 'chapter_secretary');
    expect(await screen.findByText(/This event was cancelled/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Save attendance/ })).not.toBeInTheDocument();
  });

  it('is read-only for a draft', async () => {
    renderSheet('ev-ch1-draft-bazaar', 'chapter_chairman');
    expect(await screen.findByText(/still a draft/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Save attendance/ })).not.toBeInTheDocument();
  });

  it('is read-only for a viewer who holds only attendance.read', async () => {
    renderSheet('ev-ch1-past-meeting', null, {
      grants: {
        specialAssignments: [
          {
            id: 'sa-read',
            userId: 'u-member',
            permission: 'attendance.read',
            scope: chapterScope('ch-1'),
            startsAt: new Date(Date.now() - 86_400_000).toISOString(),
            endsAt: new Date(Date.now() + 86_400_000 * 30).toISOString(),
            reason: 'test',
            approverId: 'u-officer',
            createdBy: 'u-officer',
            createdAt: new Date(Date.now() - 86_400_000).toISOString(),
            revokedAt: null,
            revokedBy: null,
            revokeReason: null,
          },
        ],
      },
    });
    expect(
      await screen.findByText(/view this attendance sheet but not change it/),
    ).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Save attendance/ })).not.toBeInTheDocument();
    for (const radio of await screen.findAllByRole('radio')) expect(radio).toBeDisabled();
  });

  it.each<DemoPersonaId>(['active_member', 'parent', 'chapter_treasurer'])(
    'shows %s the permission-denied page',
    async (persona) => {
      renderSheet(PARENTS_EVENING, persona);
      expect(
        await screen.findByRole('heading', { level: 1, name: /don.t have access/i }),
      ).toBeInTheDocument();
      expect(screen.queryByRole('radio')).not.toBeInTheDocument();
    },
  );

  it('shows the advisor the not-found state for another chapter and permission-denied for a national event', async () => {
    const other = renderSheet('ev-ch2-past-wreath', 'chapter_chairman');
    expect(await screen.findByText(/not found|doesn.t exist|couldn.t find/i)).toBeInTheDocument();
    other.unmount();
    renderSheet('ev-nat-past-portal-briefing', 'chapter_chairman');
    expect(
      await screen.findByRole('heading', { level: 1, name: /don.t have access/i }),
    ).toBeInTheDocument();
  });

  it('lets the advisor change a status on the saved meeting', async () => {
    const { user } = renderSheet('ev-ch1-past-meeting', 'chapter_chairman');
    const list = await sheetReady();
    const row = within(list).getAllByRole('listitem')[0]!;
    const group = within(row).getByRole('radiogroup');
    const current = within(group)
      .getAllByRole('radio')
      .find((r) => r.getAttribute('aria-checked') === 'true')!;
    const other = within(group)
      .getAllByRole('radio')
      .find((r) => r !== current)!;
    await user.click(other);
    await user.click(screen.getByRole('button', { name: 'Save attendance (1 change)' }));
    expect((await screen.findAllByText('Attendance saved for 1 person')).length).toBeGreaterThan(0);
    expect(db.find('attendance', (a) => a.eventId === 'ev-ch1-past-meeting')).toHaveLength(12);
  });
});

describe('EventAttendancePage: language and accessibility', () => {
  it('renders in Bulgarian', async () => {
    renderSheet(PARENTS_EVENING, 'chapter_secretary', { lang: 'bg' });
    expect(await screen.findByRole('list', { name: 'Списък за присъствие' })).toBeInTheDocument();
    expect(
      screen.getByRole('button', { name: 'Отбележи всички още неотбелязани като отсъстващи' }),
    ).toBeInTheDocument();
  });

  it.each(['en', 'bg'] as const)('has no axe violations when editable (%s)', async (lang) => {
    const { container } = renderSheet(PARENTS_EVENING, 'chapter_secretary', { lang });
    await screen.findAllByRole('radiogroup');
    expect(summarizeViolations(await axeViolations(container))).toEqual([]);
  });

  it.each(['en', 'bg'] as const)('has no axe violations when read-only (%s)', async (lang) => {
    const { container } = renderSheet('ev-ch1-meeting-next', 'chapter_secretary', { lang });
    await screen.findAllByRole('radiogroup');
    expect(summarizeViolations(await axeViolations(container))).toEqual([]);
  });
});
