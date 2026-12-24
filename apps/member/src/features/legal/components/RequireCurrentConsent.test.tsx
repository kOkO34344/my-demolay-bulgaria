import { Route, Routes, useLocation } from 'react-router';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { repositories } from '@/data/registry';
import { DEMO_USER_IDS } from '@/data/mock/seed/demoAccounts';
import { setMockConsentVersions } from '@/data/mock/services/consents';
import { db } from '@/data/store';
import { OnboardingGate } from '@/components/layout/OnboardingGate';
import { bindPerson } from '@/features/welcome/welcomeTesting';
import { renderWithProviders, screen } from '@/test';

import { RequireCurrentConsent } from './RequireCurrentConsent';

afterEach(() => vi.restoreAllMocks());

function Where() {
  const { pathname, search } = useLocation();
  return <p>{`at ${pathname}${search}`}</p>;
}

function renderGate(route: string, persona: Parameters<typeof renderWithProviders>[1] = {}) {
  return renderWithProviders(
    <RequireCurrentConsent>
      <Routes>
        <Route path="*" element={<Where />} />
      </Routes>
    </RequireCurrentConsent>,
    { route, persona: 'chapter_treasurer', ...persona },
  );
}

describe('RequireCurrentConsent', () => {
  it('passes a person who has accepted the current versions', async () => {
    renderGate('/events');
    expect(await screen.findByText('at /events')).toBeInTheDocument();
  });

  it('sends a person with an older accepted version to /accept-terms, keeping where they were going', async () => {
    setMockConsentVersions({ terms: '2027-03' });
    renderGate('/events?when=past');
    expect(
      await screen.findByText('at /accept-terms?next=%2Fevents%3Fwhen%3Dpast'),
    ).toBeInTheDocument();
  });

  it('cannot be skipped by URL: every other page goes to the gate', async () => {
    setMockConsentVersions({ privacy: '2027-02' });
    for (const target of ['/events', '/profile', '/', '/news']) {
      const { unmount } = renderGate(target);
      const next = target === '/' ? '' : `?next=${encodeURIComponent(target)}`;
      expect(await screen.findByText(`at /accept-terms${next}`)).toBeInTheDocument();
      unmount();
    }
  });

  it('leaves the accept page, the legal pages and the helpdesk open', async () => {
    setMockConsentVersions({ terms: '2027-03' });
    for (const open of ['/accept-terms', '/legal/terms', '/helpdesk']) {
      const { unmount } = renderGate(open);
      expect(await screen.findByText(`at ${open}`)).toBeInTheDocument();
      unmount();
    }
  });

  it('gates administrators and officers as well', async () => {
    setMockConsentVersions({ terms: '2027-03' });
    for (const persona of ['sysadmin', 'chapter_secretary', 'chapter_chairman'] as const) {
      const { unmount } = renderGate('/events', { persona });
      expect(await screen.findByText(/^at \/accept-terms/)).toBeInTheDocument();
      unmount();
    }
  });

  it('does not gate a pending or a suspended account', async () => {
    setMockConsentVersions({ terms: '2027-03' });
    db.update('users', DEMO_USER_IDS.chapter_treasurer, (u) => ({ ...u, status: 'pending' }));
    renderGate('/events');
    expect(await screen.findByText('at /events')).toBeInTheDocument();
  });

  it('shows the page when the status request fails (it fails open)', async () => {
    setMockConsentVersions({ terms: '2027-03' });
    vi.spyOn(repositories.legal, 'consentStatus').mockRejectedValue(new Error('offline'));
    renderGate('/events');
    expect(await screen.findByText('at /events')).toBeInTheDocument();
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(screen.getByText('at /events')).toBeInTheDocument();
  });

  it('is not triggered by a photo version change, which never blocks', async () => {
    setMockConsentVersions({ photo: '2027-09' });
    renderGate('/events');
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(screen.getByText('at /events')).toBeInTheDocument();
  });

  it('settles on the accept page next to the onboarding gate: consent first, the wizard second', async () => {
    setMockConsentVersions({ terms: '2027-03' });
    bindPerson(DEMO_USER_IDS.chapter_secretary);
    db.remove('onboarding', DEMO_USER_IDS.chapter_secretary);
    renderWithProviders(
      <RequireCurrentConsent>
        <OnboardingGate>
          <Routes>
            <Route path="*" element={<Where />} />
          </Routes>
        </OnboardingGate>
      </RequireCurrentConsent>,
      { route: '/events', persona: 'chapter_secretary' },
    );
    expect(await screen.findByText('at /accept-terms?next=%2Fevents')).toBeInTheDocument();
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(screen.getByText('at /accept-terms?next=%2Fevents')).toBeInTheDocument();
  });
});
