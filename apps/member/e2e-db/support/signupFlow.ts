import { expect, type Browser, type BrowserContext, type Page } from '@playwright/test';

import { uniqueName } from './data';
import { freshSignupPhone, installSignupFake, type SignupFake } from './fakes/signup';
import { apiAs, signInAs as signInAsPersona } from './session';

/**
 * The steps of a signup, shared by the accounts and the cross-flow specs: the invitation form, the
 * signup screens with the test-side `signup` function, the approval in the verification queue and
 * the first sign-in by email. Names, emails, DeM IDs and phones are unique per run.
 */

export const SIGNUP_PASSWORD = 'Strong!Pass2026';

/** A member who has not answered the onboarding questions is sent there first. */
export async function skipOnboarding(key: string): Promise<void> {
  expect((await (await apiAs(key)).rpc('onboarding_skip')).error).toBeNull();
}

export async function signInAs(page: Page, key: string): Promise<void> {
  await skipOnboarding(key);
  await signInAsPersona(page, key);
}

export interface Applicant {
  firstName: string;
  lastName: string;
  email: string;
  phone: string;
  demId: string;
  birthDate: string;
}

export function newApplicant(label = 'Signup'): Applicant {
  const lastName = uniqueName(label);
  const slug = lastName.toLowerCase().replace(/[^a-z0-9]+/g, '-');
  return {
    firstName: 'Mila',
    lastName,
    email: `${slug}@example.org`,
    phone: freshSignupPhone(),
    demId: `DEM-E2E-${slug.slice(-14).replace(/^-+/, '').toUpperCase()}`,
    birthDate: `${new Date().getUTCFullYear() - 16}-03-20`,
  };
}

export const fullName = (a: Applicant) => `${a.firstName} ${a.lastName}`;

/** A browser context with no session, the `signup` function faked (the invitee or applicant). */
export async function applicantContext(
  browser: Browser,
  fake: SignupFake,
): Promise<BrowserContext> {
  const context = await browser.newContext();
  await installSignupFake(context, fake);
  return context;
}

export async function fillDetails(page: Page, a: Applicant, { invited }: { invited: boolean }) {
  if (!invited) {
    await page.getByRole('radio', { name: /Active member/ }).click();
  }
  await page.getByLabel('First name').fill(a.firstName);
  await page.getByLabel('Last name').fill(a.lastName);
  await page.getByLabel(/Date of birth/).fill(a.birthDate);
  if (!invited) {
    await page.getByRole('combobox', { name: 'Chapter' }).click();
    await page.getByRole('option').first().click();
  }
  await page.getByLabel('DeM ID', { exact: true }).fill(a.demId);
  await page.getByRole('button', { name: 'Continue' }).click();
}

export async function fillAccount(page: Page, a: Applicant, { invited }: { invited: boolean }) {
  if (!invited) await page.getByLabel('Email', { exact: true }).fill(a.email);
  await page.getByLabel('Phone').fill(a.phone);
  await page.getByLabel('Password', { exact: true }).fill(SIGNUP_PASSWORD);
  await page.getByLabel('Confirm password').fill(SIGNUP_PASSWORD);
  await page.getByRole('button', { name: 'Continue' }).click();
}

export async function acceptConsents(page: Page) {
  await page.getByRole('checkbox', { name: /privacy notice/ }).check();
  await page.getByRole('checkbox', { name: /terms of use/ }).check();
  await page.getByRole('button', { name: 'Create account' }).click();
}

/** Details, account, consents: ends on the code entry step. */
export async function signUpToCodes(page: Page, a: Applicant, { invited }: { invited: boolean }) {
  await fillDetails(page, a, { invited });
  await fillAccount(page, a, { invited });
  await acceptConsents(page);
  await expect(
    page.getByRole('heading', { level: 2, name: /Confirm your email and phone/ }),
  ).toBeVisible();
}

export async function typeCodes(page: Page, codes: { emailCode: string; phoneCode: string }) {
  const [email, phone] = [page.getByRole('textbox').nth(0), page.getByRole('textbox').nth(1)];
  await email.click();
  await email.pressSequentially(codes.emailCode);
  await phone.click();
  await phone.pressSequentially(codes.phoneCode);
}

export function latestSignup(fake: SignupFake) {
  const ids = fake.signupIds();
  const id = ids[ids.length - 1];
  if (!id) throw new Error('the fake started no signup');
  return { id, ...fake.codesFor(id) };
}

/** The verification queue as `u-admin`: approve the applicant by name. */
export async function approve(browser: Browser, name: string): Promise<void> {
  const context = await browser.newContext();
  try {
    const page = await context.newPage();
    await signInAs(page, 'u-admin');
    await page.goto('/verification');
    await page.getByRole('button', { name: `Review ${name}` }).click();
    const drawer = page.getByRole('dialog', { name });
    await drawer.getByRole('button', { name: 'Approve' }).click();
    await page.getByRole('alertdialog').getByRole('button', { name: 'Approve' }).click();
    await expect(page.getByText(`${name} approved.`)).toBeVisible();
  } finally {
    await context.close();
  }
}

export async function signInByEmail(page: Page, email: string, password = SIGNUP_PASSWORD) {
  await page.goto('/login');
  await page.getByLabel('Email address').fill(email);
  await page.getByLabel('Password', { exact: true }).fill(password);
  await page.getByRole('button', { name: 'Sign in' }).click();
}

/** The invitation as the browser creates it: the officer's form, then the link shown once. */
export async function inviteInBrowser(
  page: Page,
  a: Applicant,
): Promise<{ link: string; token: string }> {
  await page.goto('/invitations');
  await page.getByRole('button', { name: 'Invite someone' }).click();
  const dialog = page.getByRole('dialog', { name: 'Invite someone to join' });
  await dialog.getByLabel('First name').fill(a.firstName);
  await dialog.getByLabel('Last name').fill(a.lastName);
  await dialog.getByLabel('Email').fill(a.email);
  await dialog.getByRole('button', { name: 'Send invitation' }).click();
  const ready = page.getByRole('dialog', { name: 'Invitation ready' });
  const link = (await ready.locator('code').innerText()).trim();
  const token = link.split('/invite/')[1] ?? '';
  expect(token).toMatch(/^[0-9a-f]{32,}$/);
  await ready.getByRole('button', { name: 'Done' }).click();
  return { link, token };
}
