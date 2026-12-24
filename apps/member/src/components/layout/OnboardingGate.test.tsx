import { Route, Routes, useLocation } from 'react-router';
import { describe, expect, it } from 'vitest';

import { OnboardingGate } from '@/components/layout/OnboardingGate';
import { DEMO_USER_IDS } from '@/data/mock/seed/demoAccounts';
import { db } from '@/data/store';
import { bindPerson } from '@/features/welcome/welcomeTesting';
import { renderWithProviders, screen } from '@/test';

const USER = DEMO_USER_IDS.chapter_secretary;

function Where() {
  const { pathname, search } = useLocation();
  return <p>{`at ${pathname}${search}`}</p>;
}

function renderApp(route: string) {
  return renderWithProviders(
    <OnboardingGate>
      <Routes>
        <Route path="*" element={<Where />} />
      </Routes>
    </OnboardingGate>,
    { route, persona: 'chapter_secretary' },
  );
}

describe('OnboardingGate and the first sign-in wizard', () => {
  it('sends a claimed member with an unfinished step to /welcome, before the questionnaire', async () => {
    bindPerson(USER);
    db.remove('onboarding', USER);
    renderApp('/events');
    expect(await screen.findByText('at /welcome?redirect=%2Fevents')).toBeInTheDocument();
  });

  it('leaves /welcome alone and lets a finished wizard through to the questionnaire gate', async () => {
    bindPerson(USER, { step: 'questionnaire' });
    db.remove('onboarding', USER);
    renderApp('/events');
    expect(await screen.findByText('at /onboarding?redirect=%2Fevents')).toBeInTheDocument();
  });

  it('does not redirect a member with no person record', async () => {
    renderApp('/events');
    expect(await screen.findByText('at /events')).toBeInTheDocument();
  });

  it('leaves the accept-again page alone: consent comes first, the wizard second', async () => {
    bindPerson(USER);
    db.remove('onboarding', USER);
    renderApp('/accept-terms');
    expect(await screen.findByText('at /accept-terms')).toBeInTheDocument();
  });
});
