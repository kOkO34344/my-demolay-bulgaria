import { expect, test, type Page } from '@playwright/test';

/**
 * Role tips after the first sign-in (M2g.10): the administrator gets the admin tour, replays it from
 * the profile, and a member gets the short member tour. The other specs run with the demo switch
 * `dm.demo.tours=off` (playwright.config.ts); this one starts without it.
 */
test.use({ storageState: { cookies: [], origins: [] } });

function collectConsoleProblems(page: Page): string[] {
  const problems: string[] = [];
  page.on('console', (message) => {
    if (message.type() === 'error' || message.type() === 'warning')
      problems.push(`${message.type()}: ${message.text()}`);
  });
  page.on('pageerror', (error) => problems.push(`pageerror: ${error.message}`));
  return problems;
}

async function signIn(page: Page, username: string, password: string) {
  await page.goto('/login');
  await page.getByLabel('Username').fill(username);
  await page.getByRole('textbox', { name: 'Password' }).fill(password);
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page).toHaveURL(/\/$/);
}

/** Steps through the tour with Next and returns every card title in order. */
async function walk(page: Page): Promise<string[]> {
  const dialog = page.getByRole('dialog');
  const titles: string[] = [];
  for (let step = 0; step < 30; step += 1) {
    titles.push((await dialog.getByRole('heading').first().innerText()).trim());
    const next = dialog.getByRole('button', { name: 'Next' });
    if (!(await next.isVisible())) break;
    await next.click();
  }
  return titles;
}

test('the administrator gets the admin tour at first sign-in and can replay it from the profile', async ({
  page,
}) => {
  const problems = collectConsoleProblems(page);
  await signIn(page, 'admin.demo', 'Demo!Admin2026');

  const dialog = page.getByRole('dialog');
  await expect(dialog).toBeVisible();
  await expect(dialog.getByTestId('tour-progress')).toHaveText(/^1 \/ \d+$/);
  const titles = await walk(page);
  // Admin cards are there; the member set is cut down to two cards so they are not crowded out.
  for (const wanted of [
    'Admin console',
    'Roles and mappings',
    'Audit log',
    'Library uploads',
    'Two-step sign-in',
    'National events',
    'Approve posts',
  ]) {
    expect(titles, wanted).toContain(wanted);
  }
  // The home-screen card closes every tour that runs in a browser tab.
  expect(titles.at(-1)).toBe('Add to your home screen');
  expect(
    titles.filter((title) => ['News', 'Calendar and your own events'].includes(title)),
  ).toHaveLength(2);

  // Done marks the sets seen: a reload does not bring the tour back.
  await dialog.getByRole('button', { name: 'Done' }).click();
  await expect(dialog).toBeHidden();
  await page.reload();
  await expect(page.getByRole('heading', { level: 1 }).first()).toBeVisible();
  await expect(page.getByRole('dialog')).toBeHidden();

  // Replay from the profile brings it back at once.
  await page.goto('/profile');
  await page.getByRole('button', { name: 'Show the tour again' }).click();
  await expect(page.getByRole('dialog')).toBeVisible();
  await expect(page.getByRole('dialog').getByTestId('tour-progress')).toHaveText(/^1 \/ \d+$/);
  await page.getByRole('dialog').getByRole('button', { name: 'Skip' }).click();
  await expect(page.getByRole('dialog')).toBeHidden();
  expect(problems).toEqual([]);
});

test('a member gets the short member tour; Escape marks nothing, Open does', async ({ page }) => {
  const problems = collectConsoleProblems(page);
  await signIn(page, 'member.demo', 'Demo!Member2026');

  const dialog = page.getByRole('dialog');
  await expect(dialog).toBeVisible();
  const titles = await walk(page);
  expect(titles).toEqual([
    'News',
    'Calendar and your own events',
    'Library',
    'Your chapter',
    'Search',
    'Help',
    'Your profile',
    'Add to your home screen',
  ]);
  expect(titles).not.toContain('Admin console');

  // Escape closes without marking: the tour is back after a reload.
  await page.keyboard.press('Escape');
  await expect(dialog).toBeHidden();
  await page.reload();
  await expect(dialog).toBeVisible();

  // Open follows the card's link and marks the tour seen.
  await dialog.getByRole('button', { name: 'Open' }).click();
  await expect(page).toHaveURL(/\/news$/);
  await expect(dialog).toBeHidden();
  await page.reload();
  await expect(page.getByRole('heading', { level: 1 }).first()).toBeVisible();
  await expect(page.getByRole('dialog')).toBeHidden();
  expect(problems).toEqual([]);
});
