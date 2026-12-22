import type * as EnvModule from '@/lib/env';
import { describe, expect, it, vi } from 'vitest';

import { clock } from '@/lib/clock';
import { renderWithProviders, screen } from '@/test';

import SignupPage from './SignupPage';

// A supabase build: people sign in by email and the database gives out its own usernames. The
// registry reads the flag while it loads and must still choose the mock; the screens read it later.
const kind = vi.hoisted(() => ({ source: 'mock' }));
vi.mock('@/lib/env', async (importOriginal) => {
  const actual = await importOriginal<typeof EnvModule>();
  return {
    ...actual,
    env: {
      ...actual.env,
      get dataSource() {
        return kind.source;
      },
    },
  };
});

describe('SignupPage in a supabase build', () => {
  it('does not promise that the email becomes a username', async () => {
    kind.source = 'supabase';
    const { user } = renderWithProviders(<SignupPage />, {
      route: '/signup',
      path: '/signup',
      persona: null,
    });
    await user.click(screen.getByRole('radio', { name: /Active member/ }));
    await user.type(screen.getByLabelText('First name'), 'Kalin');
    await user.type(screen.getByLabelText('Last name'), 'Petrov');
    await user.type(
      screen.getByLabelText(/Date of birth/),
      `${clock.now().getUTCFullYear() - 16}-03-20`,
    );
    await user.click(screen.getByRole('combobox', { name: 'Chapter' }));
    await user.click(await screen.findByRole('option', { name: 'Sveta Sofia Chapter' }));
    await user.type(screen.getByLabelText('DeM ID'), 'dem-bg-20001');
    await user.click(screen.getByRole('button', { name: 'Continue' }));

    expect(await screen.findByLabelText('Email')).toBeInTheDocument();
    expect(screen.getByText('You will sign in with this email address.')).toBeInTheDocument();
    expect(screen.getByText(/^You will sign in with your email address\./)).toBeInTheDocument();
    expect(screen.queryByText(/username/i)).not.toBeInTheDocument();
  });
});
