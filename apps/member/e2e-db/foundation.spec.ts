import { expect, test, type Page } from '@playwright/test';

import { AUTH_STORAGE_KEY } from '../src/data/supabase/constants';
import { collectConsoleProblems } from './support/console';
import { persona } from './support/personas';
import { apiAs, signInAs } from './support/session';
import { e2eCredentials } from './support/stack';

/**
 * M4a.3 foundation: the shell of the member app against the local stack. Signed in through a
 * session written by the harness (`signInAs`) or through the login form; the shell reads
 * (`get_me`, `my_subject`, `chapter_list`, `notification_unread_count`, `onboarding_mine`) must work,
 * with no console problems.
 */

const HOME_HEADING = /^Good (morning|afternoon|evening), /;

const storedSession = (page: Page) =>
  page.evaluate(
    (key) => [window.localStorage.getItem(key), window.sessionStorage.getItem(key)],
    AUTH_STORAGE_KEY,
  );

async function signOutFromMore(page: Page) {
  await page.goto('/more');
  await expect(page.getByRole('heading', { level: 1, name: 'More' })).toBeVisible();
  await page.getByRole('main').getByRole('button', { name: 'Sign out' }).click();
  await expect(page).toHaveURL(/\/login$/);
}

test.describe('shell on the stack', () => {
  test.skip(({ isMobile }) => isMobile, 'the desktop project runs the full set');

  test('u-member reaches Home, reload keeps the session, More signs out and clears storage', async ({
    page,
  }) => {
    const problems = collectConsoleProblems(page);
    await signInAs(page, 'u-member');
    await page.goto('/');
    await expect(page.getByRole('heading', { level: 1, name: HOME_HEADING })).toBeVisible();
    await expect(page.getByRole('heading', { level: 1 })).toContainText('Martin');
    const [local] = await storedSession(page);
    expect(local).not.toBeNull();

    await page.reload();
    await expect(page.getByRole('heading', { level: 1, name: HOME_HEADING })).toBeVisible();
    await expect(page).not.toHaveURL(/\/login/);

    await signOutFromMore(page);
    await expect(page.getByRole('heading', { level: 1, name: 'Sign in' })).toBeVisible();
    expect(await storedSession(page)).toEqual([null, null]);
    expect(problems).toEqual([]);
  });

  test('u-admin sees the Administration item and u-member does not', async ({ page, browser }) => {
    const problems = collectConsoleProblems(page);
    await signInAs(page, 'u-admin');
    await page.goto('/');
    const sidebar = page.getByRole('navigation', { name: 'Main navigation' });
    await expect(sidebar.getByRole('link', { name: 'Administration' })).toBeVisible();
    expect(problems).toEqual([]);

    const context = await browser.newContext({ baseURL: page.url() });
    const memberPage = await context.newPage();
    await signInAs(memberPage, 'u-member');
    await memberPage.goto('/');
    await expect(
      memberPage
        .getByRole('navigation', { name: 'Main navigation' })
        .getByRole('link', { name: 'Home' }),
    ).toBeVisible();
    await expect(
      memberPage
        .getByRole('navigation', { name: 'Main navigation' })
        .getByRole('link', { name: 'Administration' }),
    ).toHaveCount(0);
    await context.close();
  });

  test('a bad access token in storage is refreshed or cleared without a crash', async ({
    page,
  }) => {
    const problems = collectConsoleProblems(page);
    await signInAs(page, 'u-member');
    await page.addInitScript((key) => {
      // Runs after the harness script: keep the refresh token, break the access token.
      const raw = window.localStorage.getItem(key);
      if (!raw) return;
      const stored = JSON.parse(raw) as { access_token: string; expires_at: number };
      stored.access_token = 'not.a.token';
      stored.expires_at = Math.floor(Date.now() / 1000) - 60;
      window.localStorage.setItem(key, JSON.stringify(stored));
    }, AUTH_STORAGE_KEY);
    await page.goto('/');
    // supabase-js refreshes the expired token with the refresh token: Home loads.
    await expect(page.getByRole('heading', { level: 1, name: HOME_HEADING })).toBeVisible();
    expect(problems).toEqual([]);

    // With no refresh token left, the app lands on the login page instead of crashing.
    const broken = await page.context().newPage();
    const brokenProblems = collectConsoleProblems(broken);
    await broken.addInitScript((key) => {
      window.localStorage.setItem(
        key,
        JSON.stringify({
          access_token: 'not.a.token',
          refresh_token: 'nonsense',
          expires_at: 1,
          expires_in: 1,
          token_type: 'bearer',
          user: { id: 'x' },
        }),
      );
    }, AUTH_STORAGE_KEY);
    await broken.goto('/');
    await expect(broken).toHaveURL(/\/login/);
    await expect(broken.getByRole('heading', { level: 1, name: 'Sign in' })).toBeVisible();
    expect(brokenProblems.filter((p) => !/refresh|token|40\d/i.test(p))).toEqual([]);
  });

  test('a signed image URL is not reused by the next user in the same tab', async ({ page }) => {
    const problems = collectConsoleProblems(page);
    const paths: Record<string, string> = {};
    const cleanup: Array<() => Promise<void>> = [];
    try {
      for (const key of ['u-member', 'u-parent']) {
        const { id } = persona(key);
        const client = await apiAs(key);
        // "Later" on the onboarding questionnaire, so the sign-in lands on Home and not on it.
        expect((await client.rpc('onboarding_skip')).error).toBeNull();
        const path = `${id}/avatar/${crypto.randomUUID()}.png`;
        const png = Buffer.from(
          'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGNgYGD4DwABBAEAHkI8WQAAAABJRU5ErkJggg==',
          'base64',
        );
        const upload = await client.storage
          .from('avatars')
          .upload(path, png, { contentType: 'image/png', upsert: false });
        expect(upload.error).toBeNull();
        const update = await client.rpc('update_own_profile', {
          p_changes: { avatarUrl: path },
          p_request_id: crypto.randomUUID(),
        });
        expect(update.error).toBeNull();
        paths[key] = path;
        cleanup.push(async () => {
          await client.rpc('update_own_profile', {
            p_changes: { avatarUrl: null },
            p_request_id: crypto.randomUUID(),
          });
          await client.storage.from('avatars').remove([path]);
        });
      }

      const signRequests: string[] = [];
      page.on('request', (request) => {
        if (request.url().includes('/storage/v1/object/sign/')) signRequests.push(request.url());
      });

      await signInAs(page, 'u-member');
      await page.goto('/profile');
      const first = page.locator('img[src*="/storage/v1/object/sign/avatars/"]').first();
      await expect(first).toBeAttached();
      const firstSrc = (await first.getAttribute('src')) ?? '';
      expect(firstSrc).toContain(paths['u-member']);
      const signedForFirst = signRequests.length;
      expect(signedForFirst).toBeGreaterThan(0);

      // Same tab: sign out and sign in as somebody else through the form (a full reload would
      // run the harness script again and bring the first session back).
      await page
        .getByRole('navigation', { name: 'Main navigation' })
        .getByRole('button', { name: 'Sign out' })
        .click();
      await expect(page).toHaveURL(/\/login/);
      await page.getByLabel('Email address').fill(persona('u-parent').email);
      await page.getByRole('textbox', { name: 'Password' }).fill(e2eCredentials().password);
      await page.getByRole('button', { name: 'Sign in' }).click();
      await expect(page).toHaveURL(/\/$/);
      await page
        .getByRole('navigation', { name: 'Main navigation' })
        .getByRole('link', { name: 'Profile' })
        .click();
      const second = page.locator('img[src*="/storage/v1/object/sign/avatars/"]').first();
      await expect(second).toBeAttached();
      const secondSrc = (await second.getAttribute('src')) ?? '';
      expect(secondSrc).toContain(paths['u-parent']);
      expect(secondSrc).not.toBe(firstSrc);
      // The second user's request minted its own URLs.
      expect(signRequests.length).toBeGreaterThan(signedForFirst);
      expect(problems).toEqual([]);
    } finally {
      for (const undo of cleanup) await undo().catch(() => undefined);
    }
  });
});

test('the shell has no horizontal scroll at 390 px @mobile', async ({ page }) => {
  const problems = collectConsoleProblems(page);
  await page.setViewportSize({ width: 390, height: 844 });
  await signInAs(page, 'u-member');
  await page.goto('/');
  await expect(page.getByRole('heading', { level: 1, name: HOME_HEADING })).toBeVisible();
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  expect(overflow).toBeLessThanOrEqual(0);
  expect(problems).toEqual([]);
});
