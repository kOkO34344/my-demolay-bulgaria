import { expect, test, type Locator, type Page } from '@playwright/test';

/**
 * Keyboard-only use of the M2a overlays: the member drawer, the account status dialog inside it and
 * the resource form. Each opens from the keyboard, keeps Tab inside while open, closes on Escape
 * and gives focus back to what opened it. On the mobile project the drawer and the form are vaul
 * bottom sheets; on desktop they are a Radix Sheet and Dialog.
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

const focusIsInside = (overlay: Locator) =>
  overlay.evaluate((element) => element.contains(document.activeElement));

/** Tab and Shift+Tab around the overlay; focus must never leave it. */
async function expectFocusTrapped(page: Page, overlay: Locator, presses = 20) {
  await expect.poll(() => focusIsInside(overlay)).toBe(true);
  for (let i = 0; i < presses; i++) {
    await page.keyboard.press(i % 5 === 4 ? 'Shift+Tab' : 'Tab');
    expect(await focusIsInside(overlay)).toBe(true);
  }
}

test('the member drawer and the status dialog work by keyboard alone', async ({ page }) => {
  const problems = collectConsoleProblems(page);
  await signIn(page, 'advisor.demo', 'Demo!Advisor2026');
  await page.goto('/members');
  await expect(page.locator('h1')).toBeVisible();

  const row = page.getByRole('button', { name: /Simeon Atanasov/ }).first();
  await row.focus();
  await page.keyboard.press('Enter');
  const drawer = page.getByRole('dialog', { name: 'Simeon Atanasov' });
  await expect(drawer).toBeVisible();
  await expectFocusTrapped(page, drawer);

  const reactivate = drawer.getByRole('button', { name: /^Reactivate/ });
  await reactivate.focus();
  await page.keyboard.press('Enter');
  const statusDialog = page.getByRole('alertdialog');
  await expect(statusDialog).toBeVisible();
  await expectFocusTrapped(page, statusDialog, 10);
  await page.keyboard.press('Escape');
  await expect(statusDialog).toBeHidden();
  await expect(reactivate).toBeFocused();

  await page.keyboard.press('Escape');
  await expect(drawer).toBeHidden();
  await expect(page).toHaveURL(/\/members$/);
  await expect(row).toBeFocused();
  expect(problems).toEqual([]);
});

test('the resource form works by keyboard alone', async ({ page }) => {
  const problems = collectConsoleProblems(page);
  await signIn(page, 'admin.demo', 'Demo!Admin2026');
  await page.goto('/resources');
  await expect(page.locator('h1')).toBeVisible();

  const add = page.getByRole('button', { name: 'New resource' });
  await add.focus();
  await page.keyboard.press('Enter');
  const form = page.getByRole('dialog', { name: 'New resource' });
  await expect(form).toBeVisible();
  await expectFocusTrapped(page, form);

  await page.keyboard.press('Escape');
  await expect(form).toBeHidden();
  await expect(add).toBeFocused();
  expect(problems).toEqual([]);
});

test('Escape right after a confirmation opens closes only the confirmation', async ({ page }) => {
  const problems = collectConsoleProblems(page);
  await signIn(page, 'member.demo', 'Demo!Member2026');
  await page.goto('/helpdesk?ticket=tk-member-login');
  const drawer = page.getByRole('dialog', { name: /Cannot sign in after changing my phone/ });
  const close = drawer.getByRole('button', { name: 'Close ticket' });
  await expect(close).toBeVisible();

  // Without a pause: the drawer behind is still the registered top layer for some milliseconds. The
  // race is not lost every time, so it is run a few times.
  for (let i = 0; i < 5; i++) {
    await close.focus();
    await page.keyboard.press('Enter');
    const confirm = page.getByRole('alertdialog');
    await confirm.waitFor();
    await page.keyboard.press('Escape');
    await expect(confirm).toBeHidden();
    await expect(close).toBeFocused();
    await expect(page).toHaveURL(/ticket=tk-member-login/);
  }

  await page.keyboard.press('Escape');
  await expect(drawer).toBeHidden();
  expect(problems).toEqual([]);
});
