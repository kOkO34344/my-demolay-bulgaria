import { afterEach, describe, expect, it } from 'vitest';

import { createMockEventRepository } from '@/data/mock/repositories/eventRepository';
import { signInAs } from '@/data/mock/testing';
import { db } from '@/data/store';
import type { DemoPersonaId } from '@/domain';
import { ATTENDANCE_GAP_LIMIT } from '@/domain/rules';
import { clock } from '@/lib/clock';
import { renderWithProviders, screen, waitFor } from '@/test';

import { useAttendanceGaps } from './attendanceGaps';
import { useRecordAttendance } from './events';

function Probe() {
  const gaps = useAttendanceGaps();
  const record = useRecordAttendance();
  return (
    <div>
      <p data-testid="state">{gaps.isPending ? 'pending' : 'ready'}</p>
      <p data-testid="ids">{(gaps.data ?? []).map((e) => e.id).join(',')}</p>
      <button
        type="button"
        onClick={() =>
          record.mutate({
            eventId: 'ev-ch1-past-parents-evening',
            records: [{ userId: 'u-member', status: 'present' }],
          })
        }
      >
        record
      </button>
    </div>
  );
}

async function idsFor(persona: DemoPersonaId) {
  const view = renderWithProviders(<Probe />, { persona });
  await waitFor(() => expect(screen.getByTestId('state')).toHaveTextContent('ready'));
  return { ...view, ids: screen.getByTestId('ids').textContent };
}

/** A published ch-1 event that started `daysAgo` days ago; `recorded` gives it one attendance row. */
function addPastEvent(id: string, daysAgo: number, recorded: boolean) {
  const base = db.get('events', 'ev-ch1-past-parents-evening')!;
  const startsAt = new Date(clock.now().getTime() - daysAgo * 86_400_000).toISOString();
  db.upsert('events', {
    ...base,
    id,
    startsAt,
    endsAt: new Date(Date.parse(startsAt) + 3_600_000).toISOString(),
    registrationDeadline: startsAt,
  });
  if (recorded) {
    db.upsert('attendance', {
      id: `${id}:u-member`,
      eventId: id,
      userId: 'u-member',
      status: 'present',
      recordedBy: 'u-officer',
      recordedAt: startsAt,
    });
  }
}

afterEach(() => {
  signInAs('active_member');
});

describe('useAttendanceGaps', () => {
  it.each<[DemoPersonaId, string]>([
    ['chapter_secretary', 'ev-ch1-past-parents-evening'],
    ['chapter_chairman', 'ev-ch1-past-parents-evening'],
    ['national_coordinator', 'ev-ch1-past-parents-evening'],
    ['sysadmin', 'ev-ch1-past-parents-evening'],
    ['chapter_treasurer', ''],
    ['active_member', ''],
    ['parent', ''],
  ])('returns the seeded gaps for %s', async (persona, expected) => {
    const { ids } = await idsFor(persona);
    expect(ids).toBe(expected);
  });

  it('refreshes after attendance is recorded', async () => {
    const { user } = renderWithProviders(<Probe />, { persona: 'chapter_secretary' });
    await waitFor(() =>
      expect(screen.getByTestId('ids')).toHaveTextContent('ev-ch1-past-parents-evening'),
    );
    await user.click(screen.getByRole('button', { name: 'record' }));
    await waitFor(() => expect(screen.getByTestId('ids')).toHaveTextContent(/^$/));
  });

  it('applies the cap after the gap filter: an older gap is not hidden by newer recorded events', async () => {
    db.upsert('attendance', {
      id: 'ev-ch1-past-parents-evening:u-member',
      eventId: 'ev-ch1-past-parents-evening',
      userId: 'u-member',
      status: 'present',
      recordedBy: 'u-officer',
      recordedAt: clock.nowIso(),
    });
    for (let i = 0; i < ATTENDANCE_GAP_LIMIT; i += 1) addPastEvent(`ev-cap-rec-${i}`, 1 + i, true);
    addPastEvent('ev-cap-old-gap', 40, false);
    const { ids } = await idsFor('chapter_secretary');
    expect(ids).toBe('ev-cap-old-gap');
  });

  it('returns only the 10 newest of 12 gaps, newest first', async () => {
    // The seeded gap was recorded by the cap test above, so the 12 gaps below are the only ones.
    for (let i = 0; i < 12; i += 1) addPastEvent(`ev-gap-${i}`, 3 + i * 2, false);
    const { ids } = await idsFor('chapter_secretary');
    const list = (ids ?? '').split(',');
    expect(list).toHaveLength(ATTENDANCE_GAP_LIMIT);
    expect(list).toEqual([
      'ev-gap-0',
      'ev-gap-1',
      'ev-gap-2',
      'ev-gap-3',
      'ev-gap-4',
      'ev-gap-5',
      'ev-gap-6',
      'ev-gap-7',
      'ev-gap-8',
      'ev-gap-9',
    ]);
  });

  it('never meets a ForbiddenError for events the viewer may not manage', async () => {
    const events = createMockEventRepository();
    signInAs('chapter_secretary');
    await expect(events.listAttendance('ev-nat-past-portal-briefing')).rejects.toBeDefined();
    const { ids } = await idsFor('chapter_secretary');
    expect(ids).not.toContain('ev-nat-past-portal-briefing');
  });
});
