import { expect, test, type Page } from '@playwright/test';

/**
 * The accept-again gate (M2i.4) on the mock backend. `yordan.hristov` is the fictional member who
 * accepted an older version of the legal documents; the demo accounts are up to date. A child under
 * 14 and the parent's renewal need an account the mock does not seed, so they are covered by the
 * component tests (`AcceptTermsPage`, `ParentRenewCard`, `legalRepository`) and, against the
 * database, by pgTAP.
 */

const STALE = { username: 'yordan.hristov', password: 'Demo!Accept2026' };

function collectConsoleProblems(page: Page): string[] {
  const problems: string[] = [];
  page.on('console', (message) => {
    // The ten real legal files are copied in by hand at the end of M2i (M2i.0), so until then the
    // catalogue of real files is incomplete in a build; the page copes with that, and logs it.
    if (message.text().startsWith('legal content failed to load')) return;
    if (message.type() === 'error' || message.type() === 'warning')
      problems.push(`${message.type()}: ${message.text()}`);
  });
  page.on('pageerror', (error) => problems.push(`pageerror: ${error.message}`));
  return problems;
}

async function signIn(page: Page, username: string, password: string) {
  await page.goto('/login');
  await page.getByLabel(/Username|Потребителско/).fill(username);
  await page.getByRole('textbox', { name: /Password|Парола/ }).fill(password);
  await page.getByRole('button', { name: /Sign in|Вход/ }).click();
}

async function horizontalOverflow(page: Page): Promise<number> {
  return page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
}

test('a member with older versions is gated, accepts and continues', async ({ page }) => {
  const problems = collectConsoleProblems(page);
  await signIn(page, STALE.username, STALE.password);

  await expect(page).toHaveURL(/\/accept-terms$/);
  const heading = page.getByRole('heading', { level: 1, name: 'We updated these documents' });
  await expect(heading).toBeVisible();
  await expect(heading).toBeFocused();

  const terms = page.getByRole('checkbox', { name: /terms of use/ });
  const privacy = page.getByRole('checkbox', { name: /privacy notice/ });
  const photo = page.getByRole('checkbox', { name: /Photos of me/ });
  const accept = page.getByRole('button', { name: 'Accept and continue' });
  await expect(photo).not.toBeChecked();
  await expect(accept).toBeDisabled();
  await terms.check();
  await expect(accept).toBeDisabled();
  await privacy.check();
  // The photo choice is optional: Accept is enabled without it.
  await expect(accept).toBeEnabled();
  await accept.click();

  // The gate is behind the member: the next screen is the first sign-in wizard or home (consent
  // first, the wizard second), and no page sends the member back to the accept page.
  await expect(page).not.toHaveURL(/\/accept-terms/);
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
  for (const path of ['/events', '/profile']) {
    await page.goto(path);
    await expect(page).not.toHaveURL(/\/accept-terms/);
  }
  expect(problems).toEqual([]);
});

test('the gate cannot be skipped by URL, and keeps where the member was going', async ({
  page,
}) => {
  await signIn(page, STALE.username, STALE.password);
  await expect(page).toHaveURL(/\/accept-terms$/);

  await page.goto('/events');
  await expect(page).toHaveURL(/\/accept-terms\?next=%2Fevents$/);
  await page.goto('/profile');
  await expect(page).toHaveURL(/\/accept-terms\?next=%2Fprofile$/);
  // The helpdesk is exempt from this gate (the first sign-in wizard may still take it to /welcome).
  await page.goto('/helpdesk');
  await expect(page).not.toHaveURL(/accept-terms\?next=%2Fhelpdesk/);

  // Accepting from a deep link goes on to it; an outside target is ignored.
  await page.goto('/accept-terms?next=%2Fevents');
  await page.getByRole('checkbox', { name: /terms of use/ }).check();
  await page.getByRole('checkbox', { name: /privacy notice/ }).check();
  await page.getByRole('button', { name: 'Accept and continue' }).click();
  // Still on the way to /events: straight there, or through the first sign-in wizard, which keeps it.
  await expect(page).toHaveURL(/\/events$|\/welcome\?redirect=%2Fevents$/);
});

test('after accepting, the profile no longer offers a newer version', async ({ page }) => {
  await signIn(page, STALE.username, STALE.password);
  await page.getByRole('checkbox', { name: /terms of use/ }).check();
  await page.getByRole('checkbox', { name: /privacy notice/ }).check();
  await page.getByRole('button', { name: 'Accept and continue' }).click();
  await expect(page).not.toHaveURL(/\/accept-terms/);
  // The profile no longer offers a newer version (the wizard may come first on a first sign-in).
  await page.goto('/profile');
  const profile = page.getByRole('heading', { level: 1, name: 'Profile' });
  await expect(profile.or(page.getByRole('heading', { level: 1, name: 'Welcome' }))).toBeVisible();
  if (await profile.isVisible()) {
    await expect(page.getByRole('link', { name: 'Review the new version' })).toHaveCount(0);
  }
});

test('sign out from the gate works', async ({ page }) => {
  await signIn(page, STALE.username, STALE.password);
  await expect(page).toHaveURL(/\/accept-terms$/);
  await page.getByRole('button', { name: 'Sign out instead' }).click();
  await expect(page).toHaveURL(/\/login$/);
  await page.goto('/events');
  await expect(page).toHaveURL(/\/login\?redirect=%2Fevents$/);
});

test('a demo account that is up to date is never gated', async ({ page }) => {
  await page.goto('/login');
  await page.getByRole('button', { name: 'Demo access' }).click();
  await page.getByRole('button', { name: /^Active member/ }).click();
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page).toHaveURL(/\/$/);
  await page.goto('/profile');
  await expect(page).toHaveURL(/\/profile$/);
});

test('the gate reads in Bulgarian, in the singular, and fits 360 px', async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 800 });
  await signIn(page, STALE.username, STALE.password);
  await expect(page).toHaveURL(/\/accept-terms$/);
  // The language is kept in the tab's session storage and read when the app starts.
  await page.evaluate(() => window.sessionStorage.setItem('mdb.lang', 'bg'));
  await page.reload();
  await expect(
    page.getByRole('heading', { level: 1, name: 'Обновихме документите' }),
  ).toBeVisible();
  await expect(page.getByText(/Преди да продължиш/)).toBeVisible();
  await expect(page.getByRole('button', { name: 'Приеми и продължи' })).toBeDisabled();
  await page
    .getByRole('checkbox', { name: /Приемам условията за ползване|условията за ползване/ })
    .check();
  await page.getByRole('checkbox', { name: /политиката за поверителност/ }).check();
  await expect(page.getByRole('button', { name: 'Приеми и продължи' })).toBeEnabled();
  expect(await horizontalOverflow(page)).toBeLessThanOrEqual(0);
  await page.getByRole('button', { name: 'Приеми и продължи' }).click();
  await expect(page).not.toHaveURL(/\/accept-terms/);
});
