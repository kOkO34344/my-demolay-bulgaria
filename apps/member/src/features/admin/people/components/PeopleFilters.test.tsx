import { describe, expect, it, vi } from 'vitest';

import { renderWithProviders, screen } from '@/test';

import { DEFAULT_PEOPLE_URL_STATE } from '../peopleQuery';
import { PeopleFilters } from './PeopleFilters';

describe('PeopleFilters', () => {
  it('labels every control and offers Clear filters only when something is active', async () => {
    const onClear = vi.fn();
    const { rerender, user } = renderWithProviders(
      <PeopleFilters
        state={DEFAULT_PEOPLE_URL_STATE}
        onChange={() => {}}
        onClear={onClear}
        active={false}
        chapters={[]}
      />,
    );
    expect(screen.getByRole('searchbox', { name: 'Search people' })).toBeInTheDocument();
    for (const name of ['Chapter', 'Member type', 'Sign-up state', 'Wave', 'View'])
      expect(screen.getByRole('combobox', { name })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Clear filters' })).not.toBeInTheDocument();
    rerender(
      <PeopleFilters
        state={{ ...DEFAULT_PEOPLE_URL_STATE, view: 'noEmail' }}
        onChange={() => {}}
        onClear={onClear}
        active
        chapters={[]}
      />,
    );
    await user.click(screen.getByRole('button', { name: 'Clear filters' }));
    expect(onClear).toHaveBeenCalled();
  });
});
