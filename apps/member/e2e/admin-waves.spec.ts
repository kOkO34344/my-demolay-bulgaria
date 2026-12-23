import { expect, test, type Page } from '@playwright/test';

/**
 * M2d.7: rollout waves at /admin/waves as the system administrator (`admin.demo`): the cards, the
 * counts-only preview, the typed-number open dialog by keyboard, the reminder dialog, reflow at 390,
 * 360 and 320 px, and the denial of a chapter chairman. The mock database lives in the tab's
 * session storage.
 */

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

async function noHorizontalScroll(page: Page) {
  const fits = () =>
    page.evaluate(
      () => document.documentElement.scrollWidth <= document.documentElement.clientWidth,
    );
  const size = page.viewportSize();
  for (const width of [390, 360, 320]) {
    await page.setViewportSize({ width, height: size?.height ?? 844 });
    expect(await fits(), `no horizontal scroll at ${width}px`).toBe(true);
  }
  await page.setViewportSize(size ?? { width: 390, height: 844 });
}

test('the administrator previews, opens by keyboard with the typed number, and reminds', async ({
  page,
}) => {
  const problems = collectConsoleProblems(page);
  await signIn(page, 'admin.demo', 'Demo!Admin2026');
  await page.goto('/admin/waves');

  await expect(page.getByRole('heading', { level: 2, name: 'Waves' })).toBeVisible();
  await expect(page.getByRole('article')).toHaveCount(3);

  await page.getByRole('button', { name: 'Preview wave 2' }).click();
  await expect(page).toHaveURL(/wave=2/);
  await expect(page.getByRole('heading', { name: 'Preview of wave 2' })).toBeVisible();
  await expect(page.getByRole('status').filter({ hasText: /would get a link now/ })).toBeAttached();
  await noHorizontalScroll(page);

  // Open: the confirm button stays off until the wave number is typed.
  const opener = page.getByRole('button', { name: 'Open wave 2' });
  await opener.focus();
  await page.keyboard.press('Enter');
  const dialog = page.getByRole('alertdialog');
  await expect(dialog).toBeVisible();
  const send = dialog.getByRole('button', { name: /^Send \d+ links?$/ });
  await expect(send).toBeDisabled();
  await page.keyboard.type('2');
  await expect(send).toBeEnabled();
  await send.focus();
  await page.keyboard.press('Enter');
  await expect(dialog).toBeHidden();
  const result = page.getByRole('region', { name: 'Result for wave 2' });
  await expect(result).toBeVisible();
  await expect(result).toContainText(/links? sent\./);
  await noHorizontalScroll(page);

  // Remind: the limits are explained; cancel with Escape.
  await page.getByRole('button', { name: 'Send reminders for wave 2' }).click();
  const reminder = page.getByRole('alertdialog');
  await expect(reminder).toContainText(/at most 3 times, at least 7 days apart/);
  await page.keyboard.press('Escape');
  await expect(reminder).toBeHidden();

  expect(problems).toEqual([]);
});

test('a chapter chairman is denied', async ({ page }) => {
  await signIn(page, 'advisor.demo', 'Demo!Advisor2026');
  await page.goto('/admin/waves');
  await expect(page.getByRole('article')).toHaveCount(0);
  await expect(page.getByRole('heading', { name: /access/i }).first()).toBeVisible();
});
