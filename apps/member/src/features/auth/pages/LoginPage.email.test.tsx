import { Route, Routes } from 'react-router';
import type * as EnvModule from '@/lib/env';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { ForbiddenError, RateLimitedError, UnauthorizedError } from '@/data/errors';
import { repositories } from '@/data/registry';
import { axeViolations, renderWithProviders, screen, summarizeViolations } from '@/test';

import LoginPage from './LoginPage';

// A supabase build: the sign-in field takes an email address (the data still runs on the mock).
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

// The registry already chose the mock; only the screens read the flag from here on.
beforeEach(() => {
  kind.source = 'supabase';
});

function renderLogin(options: { lang?: 'en' | 'bg'; route?: string } = {}) {
  return renderWithProviders(
    <Routes>
      <Route path="/login" element={<LoginPage />} />
    </Routes>,
    { persona: null, route: options.route ?? '/login', lang: options.lang, demoMode: false },
  );
}

afterEach(() => vi.restoreAllMocks());

describe('LoginPage in a supabase build', () => {
  it('asks for an email address', () => {
    renderLogin();
    const field = screen.getByLabelText('Email address');
    expect(field).toHaveAttribute('type', 'email');
    expect(field).toHaveAttribute('autocomplete', 'username');
    expect(screen.queryByLabelText('Username')).not.toBeInTheDocument();
    expect(screen.getByText('The email address you signed up with.')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Demo access' })).not.toBeInTheDocument();
  });

  it('refuses a value without @ before any request, in both languages', async () => {
    const login = vi.spyOn(repositories.auth, 'login');
    const { user } = renderLogin();
    await user.type(screen.getByLabelText('Email address'), 'martin.georgiev');
    await user.type(screen.getByLabelText('Password'), 'whatever');
    await user.click(screen.getByRole('button', { name: 'Sign in' }));
    expect(await screen.findByText('Enter a valid email address.')).toBeInTheDocument();
    expect(screen.getByLabelText('Email address')).toHaveFocus();
    expect(login).not.toHaveBeenCalled();
  });

  it('says it in Bulgarian', async () => {
    const { user } = renderLogin({ lang: 'bg' });
    await user.type(screen.getByLabelText('Имейл адрес'), 'martin');
    await user.type(screen.getByLabelText('Парола'), 'x');
    await user.click(screen.getByRole('button', { name: 'Вход' }));
    expect(await screen.findByText('Въведете валиден имейл адрес.')).toBeInTheDocument();
  });

  it.each([
    ['en', 'Email address', 'Password', 'Sign in', 'Incorrect email address or password.'],
    ['bg', 'Имейл адрес', 'Парола', 'Вход', 'Грешен имейл адрес или парола.'],
  ] as const)('names the email in the generic refusal (%s)', async (lang, email, pw, go, text) => {
    vi.spyOn(repositories.auth, 'login').mockRejectedValue(
      new UnauthorizedError('invalid_credentials'),
    );
    const { user } = renderLogin({ lang });
    await user.type(screen.getByLabelText(email), 'ghost@example.org');
    await user.type(screen.getByLabelText(pw), 'pw');
    await user.click(screen.getByRole('button', { name: go }));
    expect(await screen.findByRole('alert')).toHaveTextContent(text);
  });

  it('keeps another sign-in refusal in its own words', async () => {
    vi.spyOn(repositories.auth, 'login').mockRejectedValue(
      new UnauthorizedError('session_expired'),
    );
    const { user } = renderLogin();
    await user.type(screen.getByLabelText('Email address'), 'ghost@example.org');
    await user.type(screen.getByLabelText('Password'), 'pw');
    await user.click(screen.getByRole('button', { name: 'Sign in' }));
    expect(await screen.findByRole('alert')).not.toHaveTextContent('Incorrect email address');
  });

  it('adds the awaiting-approval line for a pending account only', async () => {
    const login = vi
      .spyOn(repositories.auth, 'login')
      .mockRejectedValueOnce(new ForbiddenError('account_pending'))
      .mockRejectedValueOnce(new ForbiddenError('account_suspended'));
    const { user } = renderLogin();
    await user.type(screen.getByLabelText('Email address'), 'a@example.org');
    await user.type(screen.getByLabelText('Password'), 'pw');
    await user.click(screen.getByRole('button', { name: 'Sign in' }));
    expect(
      await screen.findByText('Your registration is waiting for approval from your chapter.'),
    ).toBeInTheDocument();

    await user.type(screen.getByLabelText('Password'), 'pw');
    await user.click(screen.getByRole('button', { name: 'Sign in' }));
    await screen.findByText(/suspended/i);
    expect(screen.queryByText(/waiting for approval/)).not.toBeInTheDocument();
    expect(login).toHaveBeenCalledTimes(2);
  });

  it('shows the wait of a rate limit', async () => {
    vi.spyOn(repositories.auth, 'login').mockRejectedValue(new RateLimitedError(30));
    const { user } = renderLogin();
    await user.type(screen.getByLabelText('Email address'), 'a@example.org');
    await user.type(screen.getByLabelText('Password'), 'pw');
    await user.click(screen.getByRole('button', { name: 'Sign in' }));
    expect(await screen.findByText(/Try again in \d+ seconds?/)).toBeInTheDocument();
  });

  it('tells a person whose session ended why they are here', () => {
    renderLogin({ route: '/login?reason=session_ended' });
    const title = screen.getByText('You were signed out');
    const notice = title.closest('[role="status"]');
    expect(notice).toHaveTextContent('Your session has ended');
    // Focus is on the notice, so a screen reader reads it on arrival.
    expect(notice).toHaveFocus();
  });

  it('is accessible in both languages', async () => {
    const en = renderLogin({ route: '/login?reason=session_ended' });
    expect(summarizeViolations(await axeViolations(en.container))).toEqual([]);
    en.unmount();
    const bg = renderLogin({ lang: 'bg', route: '/login?reason=session_ended' });
    expect(summarizeViolations(await axeViolations(bg.container))).toEqual([]);
  });
});
