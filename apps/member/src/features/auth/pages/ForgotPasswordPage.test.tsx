import { Route, Routes } from 'react-router';
import type * as EnvModule from '@/lib/env';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { repositories } from '@/data/registry';
import { axeViolations, renderWithProviders, screen, summarizeViolations } from '@/test';

import ForgotPasswordPage from './ForgotPasswordPage';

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

function renderPage(lang: 'en' | 'bg' = 'en') {
  return renderWithProviders(
    <Routes>
      <Route path="/forgot-password" element={<ForgotPasswordPage />} />
    </Routes>,
    { persona: null, route: '/forgot-password', lang },
  );
}

afterEach(() => {
  kind.source = 'mock';
  vi.restoreAllMocks();
});

describe('ForgotPasswordPage with usernames (demo builds)', () => {
  it('asks for a username and shows the simulated code on screen', async () => {
    const { user } = renderPage();
    await user.type(screen.getByLabelText('Username'), 'member.demo');
    await user.click(screen.getByRole('button', { name: 'Send reset code' }));
    expect(await screen.findByText('Simulated recovery')).toBeInTheDocument();
    expect(screen.queryByText('Check your email')).not.toBeInTheDocument();
  });
});

describe('ForgotPasswordPage with email (supabase builds)', () => {
  it('asks for an email address and refuses a value without @', async () => {
    kind.source = 'supabase';
    const request = vi.spyOn(repositories.auth, 'requestPasswordReset');
    const { user } = renderPage();
    const field = screen.getByLabelText('Email address');
    expect(field).toHaveAttribute('type', 'email');
    expect(screen.queryByText('Simulated recovery')).not.toBeInTheDocument();
    await user.type(field, 'member.demo');
    await user.click(screen.getByRole('button', { name: 'Send reset code' }));
    expect(await screen.findByText('Enter a valid email address.')).toBeInTheDocument();
    expect(request).not.toHaveBeenCalled();
  });

  it('says a code was emailed and shows none on screen', async () => {
    kind.source = 'supabase';
    vi.spyOn(repositories.auth, 'requestPasswordReset').mockResolvedValue({
      identifier: 'martin@example.org',
      delivery: 'email',
      expiresAt: '2026-12-21T12:00:00.000Z',
    });
    const { user, container } = renderPage();
    await user.type(screen.getByLabelText('Email address'), 'martin@example.org');
    await user.click(screen.getByRole('button', { name: 'Send reset code' }));
    expect(await screen.findByText('Check your email')).toBeInTheDocument();
    expect(screen.getByText('We sent a 6-digit code to your email address.')).toBeInTheDocument();
    expect(screen.queryByText(/Simulated/)).not.toBeInTheDocument();
    expect(summarizeViolations(await axeViolations(container))).toEqual([]);
  });

  it('is in Bulgarian too', async () => {
    kind.source = 'supabase';
    vi.spyOn(repositories.auth, 'requestPasswordReset').mockResolvedValue({
      identifier: 'martin@example.org',
      delivery: 'email',
      expiresAt: '2026-12-21T12:00:00.000Z',
    });
    const { user, container } = renderPage('bg');
    await user.type(screen.getByLabelText('Имейл адрес'), 'martin@example.org');
    await user.click(screen.getByRole('button', { name: 'Изпрати код' }));
    expect(
      await screen.findByText('Изпратихме 6-цифрен код на имейл адреса ви.'),
    ).toBeInTheDocument();
    expect(summarizeViolations(await axeViolations(container))).toEqual([]);
  });
});
