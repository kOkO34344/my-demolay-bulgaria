import { describe, expect, it, vi } from 'vitest';

import { ApiUnavailableError, ServiceError } from '@/data/errors';
import { repositories } from '@/data/registry';
import { db } from '@/data/store';
import { i18n } from '@/i18n';
import { clock } from '@/lib/clock';
import {
  act,
  axeViolations,
  renderWithProviders,
  screen,
  summarizeViolations,
  waitFor,
  within,
} from '@/test';

import SignupPage from './SignupPage';

type User = ReturnType<typeof renderSignup>['user'];

function renderSignup(lang: 'en' | 'bg' = 'en') {
  return renderWithProviders(<SignupPage />, {
    route: '/signup',
    path: '/signup',
    persona: null,
    lang,
  });
}

const bornYearsAgo = (years: number) => `${clock.now().getUTCFullYear() - years}-03-20`;

async function fillDetails(user: User, options: { birthDate?: string } = {}) {
  await user.click(screen.getByRole('radio', { name: /Active member/ }));
  await user.type(screen.getByLabelText('First name'), 'Kalin');
  await user.type(screen.getByLabelText('Last name'), 'Petrov');
  await user.type(screen.getByLabelText(/Date of birth/), options.birthDate ?? bornYearsAgo(16));
  await user.click(screen.getByRole('combobox', { name: 'Chapter' }));
  await user.click(await screen.findByRole('option', { name: 'Sveta Sofia Chapter' }));
  await user.type(screen.getByLabelText('DeM ID'), 'dem-bg-20001');
}

async function fillAccount(user: User) {
  await user.type(screen.getByLabelText('Email'), 'kalin.petrov@example.org');
  await user.type(screen.getByLabelText('Phone'), '+359 888 000 111');
  await user.type(screen.getByLabelText('Password'), 'Test!Signup2026');
  await user.type(screen.getByLabelText('Confirm password'), 'Test!Signup2026');
}

describe('SignupPage', () => {
  it('validates each step before moving on, with translated messages', async () => {
    const { user } = renderSignup();
    expect(
      screen.getByRole('heading', { level: 1, name: 'Create an account' }),
    ).toBeInTheDocument();
    expect(screen.getByText('Step 1 of 4')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Continue' }));
    expect(await screen.findAllByText('Select an option.')).toHaveLength(2);
    expect(screen.getAllByText('This field is required.').length).toBeGreaterThanOrEqual(3);
    expect(screen.getByText('Enter your DeM ID.')).toBeInTheDocument();
    expect(screen.getByLabelText('First name')).toHaveAttribute('aria-invalid', 'true');
    // Still on step 1.
    expect(screen.getByRole('heading', { level: 2, name: 'About you' })).toBeInTheDocument();
  });

  it('refuses members under 12', async () => {
    const { user } = renderSignup();
    await fillDetails(user, { birthDate: bornYearsAgo(11) });
    await user.click(screen.getByRole('button', { name: 'Continue' }));
    expect(await screen.findByText('Members must be at least 12 years old.')).toBeInTheDocument();
  });

  it('asks parents for their child’s DeM ID', async () => {
    const { user } = renderSignup();
    await user.click(screen.getByRole('radio', { name: /Parent/ }));
    expect(screen.getByLabelText('Your child’s DeM ID'.replace('’', "'"))).toBeInTheDocument();
    expect(screen.queryByLabelText('DeM ID')).not.toBeInTheDocument();
    expect(screen.getByRole('combobox', { name: "Your child's chapter" })).toBeInTheDocument();
  });

  it('shows three separate boxes: terms and privacy required, photo optional and unticked', async () => {
    const { user } = renderSignup();
    await fillDetails(user);
    await user.click(screen.getByRole('button', { name: 'Continue' }));
    await fillAccount(user);
    await user.click(screen.getByRole('button', { name: 'Continue' }));
    expect(await screen.findByRole('heading', { level: 2, name: 'Consent' })).toBeInTheDocument();
    const boxes = screen.getAllByRole('checkbox');
    expect(boxes).toHaveLength(3);
    for (const box of boxes) expect(box).not.toBeChecked();
    const photo = screen.getByRole('checkbox', { name: /Photos of me/ });
    expect(photo).toHaveAttribute('aria-required', 'false');
    // Each box shows its own version.
    expect(screen.getAllByText(/Version 2027-01/)).toHaveLength(3);
    await user.click(screen.getByRole('button', { name: 'Create account' }));
    expect(await screen.findByText('Accept the terms of use to continue.')).toBeInTheDocument();
    expect(
      screen.getByText(
        'Accept the privacy notice and the data protection information to continue.',
      ),
    ).toBeInTheDocument();
    expect(screen.getByRole('checkbox', { name: /terms of use/ })).toHaveFocus();
    expect(photo).not.toHaveAccessibleErrorMessage();
  });

  it('links the documents of each box, opening in a new tab so the form is kept', async () => {
    const { user } = renderSignup();
    await fillDetails(user);
    await user.click(screen.getByRole('button', { name: 'Continue' }));
    await fillAccount(user);
    await user.click(screen.getByRole('button', { name: 'Continue' }));
    const expected: Array<[RegExp, string]> = [
      [/^terms of use/, '/legal/terms'],
      [/youth protection policy/, '/legal/youth'],
      [/parent consent/, '/legal/parent'],
      [/privacy notice/, '/legal/privacy'],
      [/photo and video consent/, '/legal/photo'],
    ];
    for (const [name, href] of expected) {
      const link = await screen.findByRole('link', { name });
      expect(link).toHaveAttribute('href', href);
      expect(link).toHaveAttribute('target', '_blank');
    }
    expect(screen.getByRole('checkbox', { name: /terms of use/ })).not.toBeChecked();
  });

  it('creates a pending account after both codes are confirmed', async () => {
    const { user } = renderSignup();
    await fillDetails(user);
    await user.click(screen.getByRole('button', { name: 'Continue' }));
    await fillAccount(user);
    await user.click(screen.getByRole('button', { name: 'Continue' }));
    await user.click(await screen.findByRole('checkbox', { name: /terms of use/ }));
    await user.click(screen.getByRole('checkbox', { name: /privacy notice/ }));
    await user.click(screen.getByRole('button', { name: 'Create account' }));

    const notice = await screen.findByText('Simulated codes');
    const box = notice.closest('[data-slot="info-notice"]') ?? notice.parentElement?.parentElement;
    const codes = within(box as HTMLElement)
      .getAllByText(/^\d{6}$/)
      .map((element) => element.textContent ?? '');
    expect(codes).toHaveLength(2);
    expect(screen.getByText('Step 4 of 4')).toBeInTheDocument();

    const [emailCode, phoneCode] = codes;
    const inputs = screen.getAllByRole('textbox');
    await user.type(inputs[0] as HTMLElement, emailCode ?? '');
    await user.type(inputs[1] as HTMLElement, phoneCode ?? '');
    await user.click(screen.getByRole('button', { name: 'Confirm' }));

    expect(await screen.findByText('Your account is waiting for verification')).toBeInTheDocument();
    expect(screen.getByText('Your username will be kalin.petrov@example.org.')).toBeInTheDocument();
    const credential = db.find('credentials', (c) => c.username === 'kalin.petrov@example.org')[0];
    expect(db.get('users', credential?.id ?? '')?.status).toBe('pending');
  });

  it('says signup is not connected yet when the function is missing', async () => {
    vi.spyOn(repositories.signup, 'start').mockRejectedValue(new ApiUnavailableError('signup'));
    const { user } = renderSignup();
    await fillDetails(user);
    await user.click(screen.getByRole('button', { name: 'Continue' }));
    await fillAccount(user);
    await user.click(screen.getByRole('button', { name: 'Continue' }));
    await user.click(await screen.findByRole('checkbox', { name: /terms of use/ }));
    await user.click(screen.getByRole('checkbox', { name: /privacy notice/ }));
    await user.click(screen.getByRole('button', { name: 'Create account' }));
    expect(
      await screen.findByText('Signup is not connected yet. Please try again later.'),
    ).toBeInTheDocument();
  });

  it.each([
    ['en', 'We could not deliver the message. Please try again in a moment.'],
    ['bg', 'Не успяхме да изпратим съобщението. Опитай отново след малко.'],
  ] as const)('says why the codes could not be sent, in %s', async (lang, expected) => {
    vi.spyOn(repositories.signup, 'start').mockRejectedValue(
      new ServiceError('edgeErrors.errors.deliveryFailed'),
    );
    const { user } = renderSignup();
    await fillDetails(user);
    await user.click(screen.getByRole('button', { name: 'Continue' }));
    await fillAccount(user);
    await user.click(screen.getByRole('button', { name: 'Continue' }));
    await user.click(await screen.findByRole('checkbox', { name: /terms of use/ }));
    await user.click(screen.getByRole('checkbox', { name: /privacy notice/ }));
    // The form is filled in English; the answer is read in the language chosen when it arrives.
    await act(() => i18n.changeLanguage(lang));
    await user.click(screen.getByRole('button', { name: i18n.t('signup.createAccount') }));
    expect(await screen.findByText(expected)).toBeInTheDocument();
  });

  it('sends the interface language with the signup (decision 42)', async () => {
    const start = vi.spyOn(repositories.signup, 'start');
    const { user } = renderSignup('en');
    await fillDetails(user);
    await user.click(screen.getByRole('button', { name: 'Continue' }));
    await fillAccount(user);
    await user.click(screen.getByRole('button', { name: 'Continue' }));
    await user.click(await screen.findByRole('checkbox', { name: /terms of use/ }));
    await user.click(screen.getByRole('checkbox', { name: /privacy notice/ }));
    await user.click(screen.getByRole('button', { name: 'Create account' }));
    await waitFor(() => expect(start).toHaveBeenCalled());
    expect(start.mock.calls[0]?.[0]).toMatchObject({ language: 'en', invitationToken: null });
  });

  it('shows no codes when they were really sent by email and SMS', async () => {
    vi.spyOn(repositories.signup, 'start').mockResolvedValue({
      signupId: 'signup-1',
      email: 'kalin.petrov@example.org',
      phone: '+359888000111',
      delivery: 'email_sms',
      phoneCode: true,
      expiresAt: new Date(clock.now().getTime() + 30 * 60_000).toISOString(),
    });
    const { user } = renderSignup();
    await fillDetails(user);
    await user.click(screen.getByRole('button', { name: 'Continue' }));
    await fillAccount(user);
    await user.click(screen.getByRole('button', { name: 'Continue' }));
    await user.click(await screen.findByRole('checkbox', { name: /terms of use/ }));
    await user.click(screen.getByRole('checkbox', { name: /privacy notice/ }));
    await user.click(screen.getByRole('button', { name: 'Create account' }));
    expect(await screen.findByText('Codes sent')).toBeInTheDocument();
    expect(screen.queryByText('Simulated codes')).not.toBeInTheDocument();
    expect(screen.getAllByRole('textbox')).toHaveLength(2);
  });

  it('renders in Bulgarian', () => {
    renderSignup('bg');
    expect(
      screen.getByRole('heading', { level: 1, name: 'Създаване на профил' }),
    ).toBeInTheDocument();
    expect(screen.getByRole('radio', { name: /Активен член/ })).toBeInTheDocument();
  });

  it('has no axe violations', async () => {
    const { container } = renderSignup();
    await screen.findByRole('combobox', { name: 'Chapter' });
    expect(summarizeViolations(await axeViolations(container))).toEqual([]);
  });
});
