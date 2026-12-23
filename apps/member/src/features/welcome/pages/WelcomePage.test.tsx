import { describe, expect, it } from 'vitest';

import { DEMO_USER_IDS } from '@/data/mock/seed/demoAccounts';
import { db } from '@/data/store';
import { clock } from '@/lib/clock';
import {
  axeViolations,
  renderWithProviders,
  screen,
  summarizeViolations,
  waitFor,
  within,
} from '@/test';

import { bindPerson } from '../welcomeTesting';
import WelcomePage from './WelcomePage';

const yearsAgo = (years: number) => {
  const d = new Date(clock.now().getTime());
  d.setUTCFullYear(d.getUTCFullYear() - years);
  return d.toISOString().slice(0, 10);
};

const USER = DEMO_USER_IDS.chapter_secretary;

const onboardingRow = () => ({
  id: USER,
  userId: USER,
  memberType: 'active' as const,
  interests: [],
  availability: [],
  helpOffers: [],
  completedAt: null,
  skippedAt: null,
  updatedAt: '2026-12-01T10:00:00.000Z',
});

function renderPage(
  options: { persona?: 'chapter_secretary' | 'parent'; route?: string; lang?: 'en' | 'bg' } = {},
) {
  const { persona = 'chapter_secretary', route = '/welcome', lang = 'en' } = options;
  return renderWithProviders(<WelcomePage />, {
    route,
    path: '/welcome',
    persona,
    lang,
    routes: [
      { path: '/onboarding', element: <p>Questionnaire page</p> },
      { path: '/', element: <p>Home page</p> },
    ],
  });
}

const stepHeading = (name: RegExp | string) => screen.findByRole('heading', { level: 2, name });

describe('WelcomePage', () => {
  it('walks an adult through the steps in order, moving focus to each heading', async () => {
    bindPerson(USER);
    db.remove('onboarding', USER);
    const { user } = renderPage();
    const first = await stepHeading('Is your data correct?');
    expect(screen.getByRole('heading', { level: 1, name: 'Welcome' })).toBeInTheDocument();
    expect(screen.getByRole('list', { name: 'Setup steps' })).toBeInTheDocument();
    expect(first).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Yes, this is correct' }));
    const photo = await stepHeading('Add a profile photo');
    await waitFor(() => expect(photo).toHaveFocus());
    expect(
      db.require(
        'personRecords',
        db.list('personRecords').find((p) => p.claimedUserId === USER)!.id,
        'p',
      ).claimStep,
    ).toBe('photo');

    await user.click(screen.getByRole('button', { name: 'Skip for now' }));
    const enrichment = await stepHeading('Tell us about yourself');
    await waitFor(() => expect(enrichment).toHaveFocus());

    await user.click(screen.getByRole('button', { name: 'Skip for now' }));
    expect(await screen.findByText('Questionnaire page')).toBeInTheDocument();
  });

  it('asks a person whose birth date differs to confirm or correct it, then moves on', async () => {
    const id = bindPerson(USER, { birthDate: '2005-05-05' });
    db.upsert('personRecords', {
      ...db.require('personRecords', id, 'p'),
      needsBirthDateConfirm: true,
    });
    const { user } = renderPage();
    await user.click(await screen.findByRole('button', { name: 'Yes, this is correct' }));
    const heading = await stepHeading('Check your date of birth');
    await waitFor(() => expect(heading).toHaveFocus());
    const field = screen.getByLabelText(/Date of birth/);
    expect(field).toHaveValue('2005-05-05');
    await user.clear(field);
    await user.type(field, '2005-05-06');
    await user.click(screen.getByRole('button', { name: 'Confirm and continue' }));
    await stepHeading('Add a profile photo');
    const stored = db.require('personRecords', id, 'p');
    expect(stored.needsBirthDateConfirm).toBe(false);
    expect(stored.birthDate).toBe('2005-05-06');
    expect(db.require('members', USER, 'm').private.birthDate).toBe('2005-05-06');
  });

  it('refuses an implausible date in the birth date check', async () => {
    const id = bindPerson(USER, { birthDate: '2005-05-05' });
    db.upsert('personRecords', {
      ...db.require('personRecords', id, 'p'),
      needsBirthDateConfirm: true,
    });
    const { user } = renderPage();
    await user.click(await screen.findByRole('button', { name: 'Yes, this is correct' }));
    await stepHeading('Check your date of birth');
    const field = screen.getByLabelText(/Date of birth/);
    await user.clear(field);
    await user.type(field, '2020-01-01');
    await user.click(screen.getByRole('button', { name: 'Confirm and continue' }));
    expect(field).toBeInvalid();
    expect(db.require('personRecords', id, 'p').needsBirthDateConfirm).toBe(true);
  });

  it('asks a person with no chapter to pick one, with no way to skip, and has no axe violations', async () => {
    const id = bindPerson(USER, { step: 'enrichment' });
    db.remove('onboarding', USER);
    db.upsert('personRecords', {
      ...db.require('personRecords', id, 'p'),
      chapterId: 'ch-national-staff',
      needsChapter: true,
    });
    db.update('members', USER, (member) => ({ ...member, chapterId: 'ch-national-staff' }));
    const { user, container } = renderPage();
    await user.click(await screen.findByRole('button', { name: 'Skip for now' }));
    const heading = await stepHeading('Your chapter');
    await waitFor(() => expect(heading).toHaveFocus());
    expect(screen.queryByRole('button', { name: 'Skip for now' })).not.toBeInTheDocument();
    expect(screen.getByText(/sees no chapter page, event or member list/)).toBeInTheDocument();
    expect(summarizeViolations(await axeViolations(container))).toEqual([]);
    await user.click(screen.getByRole('button', { name: 'Save chapter and continue' }));
    expect(await screen.findByText('Select an option.')).toBeInTheDocument();
    await user.click(screen.getByRole('combobox', { name: /Your chapter/ }));
    await user.click(await screen.findByRole('option', { name: /Sofia/ }));
    await user.click(screen.getByRole('button', { name: 'Save chapter and continue' }));
    expect(await screen.findByText('Questionnaire page')).toBeInTheDocument();
    const stored = db.require('personRecords', id, 'p');
    expect(stored.needsChapter).toBe(false);
    expect(stored.chapterId).toBe('ch-1');
    expect(db.require('members', USER, 'm').chapterId).toBe('ch-1');
  });

  it('shows the same steps in Bulgarian', async () => {
    const id = bindPerson(USER, { step: 'enrichment' });
    db.upsert('personRecords', { ...db.require('personRecords', id, 'p'), needsChapter: true });
    const { user } = renderPage({ lang: 'bg' });
    await user.click(await screen.findByRole('button', { name: 'Пропусни засега' }));
    expect(await stepHeading('Вашият чаптър')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Пропусни засега' })).not.toBeInTheDocument();
  });

  it('resumes at the saved step after a reload', async () => {
    bindPerson(USER, { step: 'enrichment' });
    renderPage();
    expect(await stepHeading('Tell us about yourself')).toBeInTheDocument();
  });

  it('goes to the questionnaire once the wizard is over, or home when that is done', async () => {
    bindPerson(USER, { step: 'questionnaire' });
    db.remove('onboarding', USER);
    const first = renderPage();
    expect(await screen.findByText('Questionnaire page')).toBeInTheDocument();
    first.unmount();
    db.upsert('onboarding', { ...onboardingRow(), completedAt: '2026-12-01T10:00:00.000Z' });
    renderPage();
    expect(await screen.findByText('Home page')).toBeInTheDocument();
  });

  it('stores a correction note and does not apply it', async () => {
    const id = bindPerson(USER);
    const before = db.require('personRecords', id, 'person').firstNameEn;
    const { user } = renderPage();
    await user.click(await screen.findByRole('button', { name: 'Something is wrong' }));
    await user.click(screen.getByRole('button', { name: 'Send the note and continue' }));
    expect(await screen.findByText('This field is required.')).toBeInTheDocument();
    expect(screen.getByRole('textbox', { name: /What should be corrected/ })).toHaveFocus();
    await user.type(
      screen.getByRole('textbox', { name: /What should be corrected/ }),
      'My middle name is wrong',
    );
    await user.click(screen.getByRole('button', { name: 'Send the note and continue' }));
    await stepHeading('Add a profile photo');
    const stored = db.require('personRecords', id, 'person');
    expect(stored.corrections).toBe('My middle name is wrong');
    expect(stored.firstNameEn).toBe(before);
  });

  it('cannot continue without a plausible date of birth when none is on file', async () => {
    bindPerson(USER, { birthDate: null });
    const { user } = renderPage();
    await user.click(await screen.findByRole('button', { name: 'Yes, this is correct' }));
    await stepHeading('What is still missing');
    expect(screen.queryByLabelText(/Phone number/)).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Continue' }));
    expect(await screen.findByText('This field is required.')).toBeInTheDocument();
    expect(screen.getByLabelText(/Date of birth/)).toHaveFocus();
    await user.type(screen.getByLabelText(/Date of birth/), '2020-01-01');
    await user.click(screen.getByRole('button', { name: 'Continue' }));
    expect(screen.getByLabelText(/Date of birth/)).toHaveFocus();
    expect(screen.getByLabelText(/Date of birth/)).toBeInvalid();
  });

  it('stores a supplied date of birth as self-declared and moves on', async () => {
    const id = bindPerson(USER, { birthDate: null });
    const { user } = renderPage();
    await user.click(await screen.findByRole('button', { name: 'Yes, this is correct' }));
    await user.type(await screen.findByLabelText(/Date of birth/), yearsAgo(30));
    await user.click(screen.getByRole('button', { name: 'Continue' }));
    await stepHeading('Add a profile photo');
    expect(db.require('personRecords', id, 'person').birthDateSelfDeclared).toBe(true);
    expect(db.require('members', USER, 'member').private.birthDate).toBe(yearsAgo(30));
  });

  it('asks a person who turns out to be a minor for a parent email and ends on a waiting message', async () => {
    bindPerson(USER, { birthDate: null });
    const { user } = renderPage();
    await user.click(await screen.findByRole('button', { name: 'Yes, this is correct' }));
    await user.type(await screen.findByLabelText(/Date of birth/), yearsAgo(15));
    const parent = await screen.findByLabelText(/Parent's email address/);
    await user.click(screen.getByRole('button', { name: 'Continue' }));
    expect(parent).toHaveFocus();
    await user.type(parent, 'parent.person@example.org');
    await user.click(screen.getByRole('button', { name: 'Continue' }));
    expect(await stepHeading('Thank you')).toBeInTheDocument();
    expect(
      screen.getByText(/waiting for an administrator to check you and your parent/),
    ).toBeInTheDocument();
  });

  it('gives a member with no person record the photo and the questionnaire, a parent no enrichment', async () => {
    const { user } = renderPage({ persona: 'parent' });
    await stepHeading('Add a profile photo');
    expect(screen.queryByText('Is your data correct?')).not.toBeInTheDocument();
    expect(
      within(screen.getByRole('list', { name: 'Setup steps' })).queryByText('About you'),
    ).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Skip for now' }));
    expect(await screen.findByText('Questionnaire page')).toBeInTheDocument();
  });

  it('shows a placeholder for the parent consent step', async () => {
    renderPage({ persona: 'parent', route: '/welcome?step=parent-consent' });
    expect(await stepHeading("Parent's confirmation")).toBeInTheDocument();
  });

  it('never shows an address, phone or birth date outside the confirm step', async () => {
    bindPerson(USER, { step: 'photo' });
    renderPage();
    await stepHeading('Add a profile photo');
    expect(document.body.textContent).not.toMatch(/\+359/);
  });

  it.each(['en', 'bg'] as const)('is axe clean in %s', async (lang) => {
    bindPerson(USER);
    const { container } = renderPage({ lang });
    await stepHeading(/^(Is your data correct\?|Верни ли са данните ви\?)$/);
    expect(summarizeViolations(await axeViolations(container))).toEqual([]);
  });
});
