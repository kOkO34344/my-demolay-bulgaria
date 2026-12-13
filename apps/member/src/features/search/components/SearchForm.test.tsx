import { Route, Routes, useLocation } from 'react-router';
import { describe, expect, it, vi } from 'vitest';

import { useNavigate } from 'react-router';

import { axeViolations, renderWithProviders, screen, summarizeViolations } from '@/test';
import { paths } from '@/lib/routes';

import { SearchForm } from './SearchForm';

function Harness({ initial = '' }: { initial?: string }) {
  const navigate = useNavigate();
  return (
    <SearchForm
      value={initial}
      onSearch={(q) => void navigate(paths.search({ q }))}
      landmarkLabel="Site search"
      label="Search the member area"
    />
  );
}

function Where() {
  const location = useLocation();
  return <p data-testid="where">{location.pathname + location.search}</p>;
}

function renderForm(initial = '') {
  return renderWithProviders(
    <>
      <Harness initial={initial} />
      <Routes>
        <Route path="*" element={<Where />} />
      </Routes>
    </>,
    { route: '/more' },
  );
}

describe('SearchForm', () => {
  it('is a labelled search landmark', () => {
    renderForm();
    const form = screen.getByRole('search', { name: 'Site search' });
    expect(form).toBeInTheDocument();
    expect(screen.getByRole('searchbox', { name: 'Search the member area' })).toBeInTheDocument();
  });

  it('submits with Enter and navigates to the search page with the query', async () => {
    const { user } = renderForm();
    await user.type(screen.getByRole('searchbox'), '  Sveta   Sofia {Enter}');
    expect(screen.getByTestId('where')).toHaveTextContent('/search?q=Sveta+Sofia');
  });

  it('submits with the button', async () => {
    const { user } = renderForm();
    await user.type(screen.getByRole('searchbox'), 'welcome');
    await user.click(screen.getByRole('button', { name: 'Search' }));
    expect(screen.getByTestId('where')).toHaveTextContent('/search?q=welcome');
  });

  it('keeps the user in place and shows an alert for a short query', async () => {
    const { user } = renderForm();
    await user.type(screen.getByRole('searchbox'), 'a{Enter}');
    expect(screen.getByRole('alert')).toHaveTextContent('Type at least 2 characters to search.');
    expect(screen.getByTestId('where')).toHaveTextContent('/more');
    await user.type(screen.getByRole('searchbox'), 'b');
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  it('pre-fills from the committed value', () => {
    renderForm('iliev');
    expect(screen.getByRole('searchbox')).toHaveValue('iliev');
  });

  it('reports a debounced draft when asked', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      const onDraftChange = vi.fn();
      const { user } = renderWithProviders(
        <SearchForm
          onSearch={() => undefined}
          onDraftChange={onDraftChange}
          liveDelayMs={50}
          landmarkLabel="Search"
          label="Search"
        />,
      );
      await user.type(screen.getByRole('searchbox'), ' abc ');
      await vi.advanceTimersByTimeAsync(100);
      expect(onDraftChange).toHaveBeenLastCalledWith('abc');
    } finally {
      vi.useRealTimers();
    }
  });

  it('has no axe violations', async () => {
    const { container } = renderForm();
    expect(summarizeViolations(await axeViolations(container))).toEqual([]);
  });
});
