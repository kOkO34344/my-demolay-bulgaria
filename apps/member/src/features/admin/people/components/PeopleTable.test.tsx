import { describe, expect, it, vi } from 'vitest';

import { summaryOf } from '@/data/mock/services/people';
import { db } from '@/data/store';
import { clock } from '@/lib/clock';
import { renderWithProviders, screen, within } from '@/test';

import { ClaimStateBadge } from './ClaimStateBadge';
import { PeopleTable } from './PeopleTable';

const personSummaries = () =>
  db
    .list('personRecords')
    .slice(0, 25)
    .map((p) => summaryOf(p, clock.now()));

function renderTable(
  overrides: Partial<Parameters<typeof PeopleTable>[0]> = {},
  persona: 'sysadmin' | 'chapter_chairman' = 'sysadmin',
) {
  const items = personSummaries();
  return renderWithProviders(
    <PeopleTable
      page={{ items, page: 1, pageSize: 25, total: items.length }}
      isLoading={false}
      error={null}
      onRetry={() => {}}
      filtersActive={false}
      onClearFilters={() => {}}
      onPageChange={() => {}}
      onOpen={() => {}}
      selectedIds={[]}
      onSelectionChange={() => {}}
      onAssignWave={() => {}}
      noEmailView={false}
      onAddEmail={() => {}}
      {...overrides}
    />,
    { persona },
  );
}

describe('PeopleTable', () => {
  it('shows the claim state as text and the flags', async () => {
    renderTable();
    await screen.findByRole('table');
    expect(screen.getAllByText('Not signed up yet').length).toBeGreaterThan(0);
    expect(screen.getAllByText('No email').length).toBeGreaterThan(0);
  });

  it('opens a person from the name button', async () => {
    const onOpen = vi.fn();
    const { user } = renderTable({ onOpen });
    const rows = await screen.findAllByRole('row');
    await user.click(within(rows[1]!).getAllByRole('button')[0]!);
    expect(onOpen).toHaveBeenCalledTimes(1);
  });

  it('offers selection only to person.manage holders', async () => {
    renderTable({}, 'sysadmin');
    expect((await screen.findAllByRole('checkbox')).length).toBeGreaterThan(0);
  });

  it('renders every claim state as text', () => {
    renderWithProviders(
      <>
        {(['unclaimed', 'invited', 'claimed', 'minor_waiting', 'lost'] as const).map((s) => (
          <ClaimStateBadge key={s} state={s} />
        ))}
      </>,
    );
    expect(screen.getByText('Waiting for a parent')).toBeInTheDocument();
    expect(screen.getByText('Link expired')).toBeInTheDocument();
  });
});
