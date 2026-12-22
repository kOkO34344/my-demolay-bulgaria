import { expect, type Browser, type Page } from '@playwright/test';
import { createClient } from '@supabase/supabase-js';

import { stackEnv } from '../../src/test/stack/env';
import { uniqueName } from './data';
import { apiAs, signInAs as signInAsPersona } from './session';
import { codesFor, nextSmsPhone, resetFunctionLimits, sinkMessages } from './sink';

/**
 * The steps of a signup, shared by the accounts, cross-flow and M4b specs: the invitation form, the
 * signup screens (the codes are read from the message sink), the approval in the verification queue
 * and the first sign-in by email. Names, emails, DeM IDs and phones are unique per run.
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

/** Keep `label` short: a long name overflows the member cards at 320 px (see the roster spec). */
export function newApplicant(label = 'Signup'): Applicant {
  const lastName = uniqueName(label);
  const slug = lastName.toLowerCase().replace(/[^a-z0-9]+/g, '-');
  return {
    firstName: 'Mila',
    lastName,
    email: `${slug}@example.org`,
    phone: nextSmsPhone(),
    demId: `DEM-E2E-${slug.slice(-14).replace(/^-+/, '').toUpperCase()}`,
    birthDate: `${new Date().getUTCFullYear() - 16}-03-20`,
  };
}

export const fullName = (a: Applicant) => `${a.firstName} ${a.lastName}`;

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
  // One machine runs the whole suite: without this it would hit the per-address signup limits.
  resetFunctionLimits();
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

/** The two codes of a signup, from the mail and the SMS in the sink. */
export async function signupCodes(a: Pick<Applicant, 'email' | 'phone'>) {
  return { emailCode: await codesFor(a.email), phoneCode: await codesFor(a.phone) };
}

/** The link of the invitation mail to `email`, once it has arrived. */
export async function invitationMailLink(email: string, token: string): Promise<string> {
  let link = '';
  await expect
    .poll(async () => {
      const [mail] = await sinkMessages({ to: email, limit: 1 });
      link = /https?:\/\/\S+\/invite\/[0-9a-f]+/.exec(mail?.text ?? '')?.[0] ?? '';
      return link.endsWith(`/invite/${token}`);
    })
    .toBe(true);
  return link;
}

/** One call of the `signup` function without the browser, for a test's setup. */
export async function signupCall(body: unknown): Promise<{ status: number; body: unknown }> {
  const env = stackEnv();
  resetFunctionLimits();
  const response = await fetch(`${env.SUPABASE_URL}/functions/v1/signup`, {
    method: 'POST',
    headers: {
      apikey: env.SUPABASE_ANON_KEY,
      authorization: `Bearer ${env.SUPABASE_ANON_KEY}`,
      'content-type': 'application/json',
    },
    body: JSON.stringify(body),
  });
  return { status: response.status, body: (await response.json()) as unknown };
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
  // Invitations per person and hour are limited as well.
  resetFunctionLimits();
  await dialog.getByRole('button', { name: 'Send invitation' }).click();
  const ready = page.getByRole('dialog', { name: 'Invitation ready' });
  const link = (await ready.locator('code').innerText()).trim();
  const token = link.split('/invite/')[1] ?? '';
  expect(token).toMatch(/^[0-9a-f]{32,}$/);
  await ready.getByRole('button', { name: 'Done' }).click();
  return { link, token };
}

const CHAPTER_1 = 'c0a00000-0000-4000-8000-000000000001';

/**
 * A throwaway active member of chapter 1, made through the `signup` function and approved, with the
 * onboarding questions skipped. For specs that change a person's own settings, password or numbers.
 */
export async function newActiveMember(
  label: string,
  language: 'bg' | 'en' = 'en',
): Promise<Applicant & { id: string }> {
  const person = newApplicant(label);
  const admin = await apiAs('u-admin');
  const options = (await admin.rpc('signup_options')).data as { consentVersions: unknown };
  const start = await signupCall({
    action: 'start',
    input: {
      memberType: 'active',
      firstName: person.firstName,
      lastName: person.lastName,
      email: person.email,
      phone: person.phone,
      birthDate: person.birthDate,
      chapterId: CHAPTER_1,
      demId: person.demId,
      childDemId: null,
      password: SIGNUP_PASSWORD,
      consents: { privacy: true, terms: true, photo: false },
      consentVersions: options.consentVersions,
      invitationToken: null,
      language,
    },
  });
  expect(start.status).toBe(200);
  const id = (start.body as { signupId: string }).signupId;
  const verified = await signupCall({
    action: 'verify',
    signupId: id,
    ...(await signupCodes(person)),
  });
  expect(verified.body).toMatchObject({ verified: true });
  const approved = await admin.rpc('verification_decide', {
    p_user_id: id,
    p_decision: 'approve',
    p_reason: '',
    p_request_id: crypto.randomUUID(),
  });
  expect(approved.error).toBeNull();

  const env = stackEnv();
  const client = createClient(env.SUPABASE_URL, env.SUPABASE_ANON_KEY, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const session = await client.auth.signInWithPassword({
    email: person.email,
    password: SIGNUP_PASSWORD,
  });
  expect(session.error).toBeNull();
  expect((await client.rpc('onboarding_skip')).error).toBeNull();
  return { ...person, id };
}
