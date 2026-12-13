import { describe, expect, it, vi } from 'vitest';

import type { AttendanceEntry } from '@/domain';
import { axeViolations, renderWithProviders, screen, summarizeViolations } from '@/test';

import { AttendanceNotice } from './AttendanceNotice';
import { AttendanceRow } from './AttendanceRow';
import { AttendanceSummary } from './AttendanceSummary';
import { AttendanceToolbar } from './AttendanceToolbar';

const entry = {
  person: { id: 'u1', displayName: { en: 'Ivan Petrov', bg: 'Иван Петров' }, avatarUrl: null },
  chapterId: 'ch-1',
  rsvp: 'going',
  record: null,
} as AttendanceEntry;

describe('attendance parts', () => {
  it('row: a three-option group named after the person, with the reply as text', async () => {
    const onChange = vi.fn();
    const { user, container } = renderWithProviders(
      <ul>
        <AttendanceRow entry={entry} status={null} disabled={false} onChange={onChange} />
      </ul>,
    );
    expect(screen.getByText('Going')).toBeInTheDocument();
    expect(screen.getByRole('radiogroup', { name: 'Attendance: Ivan Petrov' })).toBeInTheDocument();
    await user.click(screen.getByRole('radio', { name: 'Excused' }));
    expect(onChange).toHaveBeenCalledWith('excused');
    expect(summarizeViolations(await axeViolations(container))).toEqual([]);
  });

  it('summary: a live region with the counts and the message', () => {
    renderWithProviders(
      <AttendanceSummary
        counts={{ present: 2, absent: 1, excused: 0, unmarked: 4, going: 3 }}
        message="3 people marked absent."
      />,
    );
    const region = screen.getByRole('status', { name: 'Attendance summary' });
    expect(region).toHaveTextContent('Not yet marked4');
    expect(region).toHaveTextContent('3 people marked absent.');
  });

  it('notice: explains the mode', () => {
    renderWithProviders(<AttendanceNotice mode="notStarted" />);
    expect(screen.getByText('Attendance can be recorded after the event starts.')).toBeVisible();
  });

  it('toolbar: disables bulk buttons that have nothing to do and hides them when read-only', () => {
    const noop = () => undefined;
    const base = {
      query: '',
      onQueryChange: noop,
      shown: 3,
      dirty: false,
      onMarkGoing: noop,
      onMarkAbsent: noop,
      onDiscard: noop,
    };
    const { rerender } = renderWithProviders(
      <AttendanceToolbar {...base} canEdit canMarkGoing={false} canMarkAbsent={false} />,
    );
    expect(
      screen.getByRole('button', { name: 'Mark everyone not yet marked as absent' }),
    ).toBeDisabled();
    expect(screen.getByText('3 people shown')).toBeInTheDocument();
    rerender(
      <AttendanceToolbar {...base} canEdit={false} canMarkGoing={false} canMarkAbsent={false} />,
    );
    expect(screen.queryByRole('button', { name: /Mark everyone/ })).not.toBeInTheDocument();
  });
});
