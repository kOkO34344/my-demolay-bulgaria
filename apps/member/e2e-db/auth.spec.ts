import { expect, test, type Page } from '@playwright/test';

import { AUTH_STORAGE_KEY } from '../src/data/supabase/constants';
import { collectConsoleProblems } from './support/console';
import { adminClient } from './support/admin';
import { mailbox } from './support/mail';
import { persona } from './support/personas';
import { apiAs, signInAs } from './support/session';
import { e2eCredentials } from './support/stack';

/**
 * M4a.5 auth: sign in by email, the refusals, forgot password with the emailed code, change password
 * from the profile, and how the session ends. Password flows use `x-adult-member` (reset and
 * change) and put the fixture password back in a `finally`.
 */

const HOME_HEADING = /^Good (morning|afternoon|evening), /;
const NEW_PASSWORD = 'Brand!New-Pass-2026';
const SAME_PASSWORD = 'Choose a password different from your current one.';

async function skipOnboarding(key: string): Promise<void> {
  expect((await (await apiAs(key)).rpc('onboarding_skip')).error).toBeNull();
}

async function restorePassword(key: string): Promise<void> {
  const { error } = await adminClient().auth.admin.updateUserById(persona(key).id, {
    password: e2eCredentials().password,
  });
  if (error) throw error;
}

async function fillLogin(page: Page, email: string, password: string, remember = false) {
  await page.getByLabel('Email address').fill(email);
  await page.getByLabel('Password', { exact: true }).fill(password);
  if (remember) await page.getByRole('checkbox', { name: 'Remember me' }).check();
  await page.getByRole('button', { name: 'Sign in' }).click();
}

const noHorizontalScroll = (page: Page) =>
  page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth);

const storedSession = (page: Page) =>
  page.evaluate(
    (key) => [window.localStorage.getItem(key), window.sessionStorage.getItem(key)],
    AUTH_STORAGE_KEY,
  );

test.describe('sign in by email', () => {
  test('u-member signs in with the form and reaches Home @mobile', async ({ page }) => {
    const problems = collectConsoleProblems(page);
    await skipOnboarding('u-member');
    await page.goto('/login');
    await expect(page.getByLabel('Email address')).toHaveAttribute('type', 'email');
    await expect(page.getByRole('button', { name: 'Demo access' })).toHaveCount(0);
    await fillLogin(page, persona('u-member').email, persona('u-member').password);
    await expect(page.getByRole('heading', { level: 1, name: HOME_HEADING })).toBeVisible();
    expect(problems).toEqual([]);
  });

  test('a wrong password and an unknown email give the same generic error', async ({ page }) => {
    const problems = collectConsoleProblems(page);
    await page.goto('/login');
    await fillLogin(page, persona('u-member').email, 'not-the-password');
    await expect(page.getByRole('alert')).toContainText('Incorrect email address or password.');
    await page.getByLabel('Email address').fill('nobody@example.org');
    await page.getByLabel('Password', { exact: true }).fill('another-wrong-one');
    await page.getByRole('button', { name: 'Sign in' }).click();
    await expect(page.getByRole('alert')).toContainText('Incorrect email address or password.');
    expect(problems.filter((p) => !/40\d|Failed to load resource/.test(p))).toEqual([]);
  });

  test('an address without @ is refused inline, before any request', async ({ page }) => {
    let requests = 0;
    page.on('request', (request) => {
      if (/\/auth\/v1\/token/.test(request.url())) requests += 1;
    });
    await page.goto('/login');
    await page.getByLabel('Email address').fill('martin.georgiev');
    await page.getByLabel('Password', { exact: true }).fill('whatever');
    await page.getByRole('button', { name: 'Sign in' }).click();
    await expect(page.getByText('Enter a valid email address.')).toBeVisible();
    await expect(page.getByLabel('Email address')).toBeFocused();
    expect(requests).toBe(0);
  });

  const refusals: Array<[string, RegExp, RegExp | null]> = [
    ['x-locked-pending', /waiting for verification/, /waiting for approval from your chapter/],
    ['x-locked-suspended', /suspended/, null],
    ['x-locked-expelled', /cannot sign in/, null],
  ];
  for (const [key, message, extra] of refusals) {
    test(`${key} sees its typed refusal @mobile`, async ({ page }) => {
      const problems = collectConsoleProblems(page);
      await page.goto('/login');
      await fillLogin(page, persona(key).email, persona(key).password);
      const alert = page.getByRole('alert').filter({ hasText: "Couldn't sign in" });
      await expect(alert).toContainText(message);
      if (extra) await expect(alert).toContainText(extra);
      await expect(page).toHaveURL(/\/login/);
      expect(await storedSession(page)).toEqual([null, null]);
      expect(problems.filter((p) => !/40\d|Failed to load resource/.test(p))).toEqual([]);
    });
  }

  test('reflows at 390 and 320 px and the error summary focuses the first invalid field', async ({
    page,
  }) => {
    await page.goto('/login');
    for (const width of [390, 320]) {
      await page.setViewportSize({ width, height: 800 });
      expect(await noHorizontalScroll(page)).toBe(true);
    }
    await page.getByRole('button', { name: 'Sign in' }).click();
    await expect(page.getByLabel('Email address')).toBeFocused();
    await expect(page.getByLabel('Email address')).toHaveAttribute('aria-invalid', 'true');
  });

  test('remember me keeps the session in a new page, not remembering loses it', async ({
    page,
    browser,
  }) => {
    await skipOnboarding('u-member');

    await page.goto('/login');
    await fillLogin(page, persona('u-member').email, persona('u-member').password, true);
    await expect(page.getByRole('heading', { level: 1, name: HOME_HEADING })).toBeVisible();
    const [local, session] = await storedSession(page);
    expect(local).not.toBeNull();
    expect(session).toBeNull();
    const sibling = await page.context().newPage();
    await sibling.goto('/');
    await expect(sibling.getByRole('heading', { level: 1, name: HOME_HEADING })).toBeVisible();

    const context = await browser.newContext({ baseURL: page.url() });
    const forgetful = await context.newPage();
    await forgetful.goto('/login');
    await fillLogin(forgetful, persona('u-member').email, persona('u-member').password, false);
    await expect(forgetful.getByRole('heading', { level: 1, name: HOME_HEADING })).toBeVisible();
    const [forgetfulLocal, forgetfulSession] = await storedSession(forgetful);
    expect(forgetfulLocal).toBeNull();
    expect(forgetfulSession).not.toBeNull();
    const second = await context.newPage();
    await second.goto('/');
    await expect(second).toHaveURL(/\/login/);
    await context.close();
  });
});

test.describe('passwords', () => {
  test.skip(({ isMobile }) => isMobile, 'desktop only');

  test('forgot password: the emailed code sets a new password', async ({ page }) => {
    const key = 'x-adult-member';
    const { email } = persona(key);
    const problems = collectConsoleProblems(page);
    try {
      await skipOnboarding(key);
      const known = new Set((await mailbox.list(email)).map((m) => m.ID));
      await page.goto('/forgot-password');
      await expect(page.getByLabel('Email address')).toBeVisible();
      await expect(page.getByText('Simulated recovery')).toHaveCount(0);
      await page.getByLabel('Email address').fill(email);
      await page.getByRole('button', { name: 'Send reset code' }).click();
      await expect(page.getByText('We sent a 6-digit code to your email address.')).toBeVisible();

      const mail = await mailbox.waitForMail({ to: email, ignore: known });
      await page
        .getByRole('textbox', { name: /Reset code|digit/i })
        .first()
        .fill(mailbox.codeIn(mail));
      // The old password is refused after the code was used up: the same code still works for the next try.
      await page.getByLabel('New password', { exact: true }).fill(persona(key).password);
      await page.getByLabel('Confirm new password').fill(persona(key).password);
      await page.getByRole('button', { name: 'Reset password' }).click();
      await expect(page.getByText(SAME_PASSWORD)).toBeVisible();
      expect(await storedSession(page)).toEqual([null, null]);
      await page.getByLabel('New password', { exact: true }).fill(NEW_PASSWORD);
      await page.getByLabel('Confirm new password').fill(NEW_PASSWORD);
      await page.getByRole('button', { name: 'Reset password' }).click();
      await expect(page.getByText('Your password has been reset.')).toBeVisible();

      await page.getByRole('link', { name: 'Go to sign in' }).click();
      await fillLogin(page, email, NEW_PASSWORD);
      await expect(page.getByRole('heading', { level: 1, name: HOME_HEADING })).toBeVisible();
      // The refused password is the only failed request.
      expect(problems.filter((p) => !/status of 422/.test(p))).toEqual([]);
    } finally {
      await restorePassword(key);
    }
  });

  test('forgot password: a wrong code is a field error', async ({ page }) => {
    const { email } = persona('u-advisor');
    await page.goto('/forgot-password');
    await page.getByLabel('Email address').fill(email);
    await page.getByRole('button', { name: 'Send reset code' }).click();
    await expect(page.getByText('We sent a 6-digit code to your email address.')).toBeVisible();
    await page
      .getByRole('textbox', { name: /Reset code|digit/i })
      .first()
      .fill('000000');
    await page.getByLabel('New password', { exact: true }).fill(NEW_PASSWORD);
    await page.getByLabel('Confirm new password').fill(NEW_PASSWORD);
    await page.getByRole('button', { name: 'Reset password' }).click();
    await expect(
      page.getByText('That code is incorrect or has expired. Request a new one.'),
    ).toBeVisible();
  });

  test('change password from the profile, then sign in with the new one', async ({ page }) => {
    const key = 'x-adult-member';
    const { email, password } = persona(key);
    const problems = collectConsoleProblems(page);
    try {
      await skipOnboarding(key);
      await signInAs(page, key);
      await page.goto('/profile#password');
      const form = page.getByRole('region', { name: 'Change password' });
      await form.getByLabel('Current password').fill('wrong-current-password');
      await form.getByLabel('New password', { exact: true }).fill(NEW_PASSWORD);
      await form.getByLabel('Confirm new password').fill(NEW_PASSWORD);
      await form.getByRole('button', { name: 'Change password' }).click();
      await expect(page.getByText('Your current password is incorrect.')).toBeVisible();

      await form.getByLabel('Current password').fill(password);
      await form.getByRole('button', { name: 'Change password' }).click();
      await expect(
        page.getByText('Your password was changed. Use it the next time you sign in.'),
      ).toBeVisible();
      expect(problems.filter((p) => !/40\d|Failed to load resource/.test(p))).toEqual([]);

      const fresh = await page.context().browser()!.newContext({ baseURL: page.url() });
      const next = await fresh.newPage();
      await next.goto('/login');
      await fillLogin(next, email, password);
      await expect(next.getByRole('alert')).toContainText('Incorrect email address or password.');
      await fillLogin(next, email, NEW_PASSWORD);
      await expect(next.getByRole('heading', { level: 1, name: HOME_HEADING })).toBeVisible();
      await fresh.close();
    } finally {
      await restorePassword(key);
    }
  });
});

test.describe('the session ends', () => {
  test.skip(({ isMobile }) => isMobile, 'desktop only');

  test('a sign-out in another tab returns this tab to the login page with a notice', async ({
    page,
  }) => {
    const problems = collectConsoleProblems(page);
    await skipOnboarding('u-member');
    await signInAs(page, 'u-member');
    await page.goto('/');
    await expect(page.getByRole('heading', { level: 1, name: HOME_HEADING })).toBeVisible();

    const other = await page.context().newPage();
    await other.goto('/more');
    await other.getByRole('main').getByRole('button', { name: 'Sign out' }).click();
    await expect(other).toHaveURL(/\/login/);

    await expect(page).toHaveURL(/\/login\?reason=session_ended/);
    await expect(page.getByText('You were signed out')).toBeVisible();
    await expect(
      page.getByText('Your session has ended. Please sign in again to continue.'),
    ).toBeVisible();
    expect(await storedSession(page)).toEqual([null, null]);
    // The browser logs the requests the revoked session still had in flight.
    expect(problems.filter((p) => !/status of 401/.test(p))).toEqual([]);
  });

  test('a revoked session ends on the next token refresh', async ({ page }) => {
    const problems = collectConsoleProblems(page);
    await skipOnboarding('u-member');
    // Revoke only the session the page will hold (a global sign-out would end other specs' sessions).
    await signInAs(page, 'u-member');
    await page.clock.install();
    await page.goto('/');
    await expect(page.getByRole('heading', { level: 1, name: HOME_HEADING })).toBeVisible();
    const stored = await page.evaluate(
      (key) => JSON.parse(window.localStorage.getItem(key) ?? '{}') as { access_token: string },
      AUTH_STORAGE_KEY,
    );
    const { error } = await adminClient().auth.admin.signOut(stored.access_token, 'local');
    expect(error).toBeNull();

    await page.clock.fastForward('02:00:00');
    await expect(page).toHaveURL(/\/login\?reason=session_ended/);
    await expect(page.getByText('You were signed out')).toBeVisible();
    expect(problems.filter((p) => !/40\d|Failed to load resource|refresh|token/i.test(p))).toEqual(
      [],
    );
  });

  test('an expired session with a revoked refresh token lands on the login page', async ({
    page,
  }) => {
    await skipOnboarding('u-member');
    await signInAs(page, 'u-member');
    await page.addInitScript((key) => {
      const raw = window.localStorage.getItem(key);
      if (!raw) return;
      const stored = JSON.parse(raw) as { refresh_token: string; expires_at: number };
      stored.refresh_token = 'revoked-refresh-token';
      stored.expires_at = Math.floor(Date.now() / 1000) - 60;
      window.localStorage.setItem(key, JSON.stringify(stored));
    }, AUTH_STORAGE_KEY);
    await page.goto('/');
    await expect(page).toHaveURL(/\/login/);
    await expect(page.getByRole('heading', { level: 1, name: 'Sign in' })).toBeVisible();
  });
});
