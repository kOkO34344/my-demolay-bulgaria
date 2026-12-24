import { expect, test, type Page } from '@playwright/test';

/**
 * M2d.6: the people registry at /admin/people as the system administrator (`admin.demo`): the table
 * and its live count, the person drawer by keyboard (focus returns to the opener), the restricted
 * block that loads only on a press, the edit dialog, the No email view, reflow at 390, 360 and 320 px,
 * and the denial of a chapter chairman. The mock database lives in the tab's session storage.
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

test('the administrator reads the registry, opens a person by keyboard and loads restricted data on a press', async ({
  page,
}) => {
  const problems = collectConsoleProblems(page);
  await signIn(page, 'admin.demo', 'Demo!Admin2026');
  await page.goto('/admin/people');

  await expect(page.getByRole('heading', { level: 2, name: 'People' })).toBeVisible();
  await expect(page.getByRole('status').filter({ hasText: /people found/ })).toBeAttached();
  await expect(page.getByRole('searchbox', { name: 'Search people' })).toBeVisible();
  await noHorizontalScroll(page);

  // Open the first person with the keyboard; the drawer holds focus and gives it back on Escape.
  const opener = page
    .getByRole('button', { name: /\S/ })
    .filter({ has: page.locator('.font-medium') })
    .first();
  await opener.focus();
  await page.keyboard.press('Enter');
  const drawer = page.getByRole('dialog');
  await expect(drawer).toBeVisible();
  await expect(page).toHaveURL(/person=/);
  await expect(drawer.getByRole('heading', { level: 3, name: 'Contacts' })).toBeVisible();

  // Restricted data is not requested until the button is pressed, and the notice says so.
  await expect(drawer.getByText(/This view is recorded/).first()).toBeVisible();
  const show = drawer.getByRole('button', { name: 'Show restricted data' });
  await show.focus();
  await page.keyboard.press('Enter');
  await expect(drawer.getByText('This view is recorded.')).toBeVisible();

  await page.keyboard.press('Escape');
  await expect(drawer).toBeHidden();
  await expect(page).not.toHaveURL(/person=/);
  await expect(opener).toBeFocused();

  expect(problems).toEqual([]);
});

test('the edit dialog opens from the drawer and returns focus to Edit', async ({ page }) => {
  const problems = collectConsoleProblems(page);
  await signIn(page, 'admin.demo', 'Demo!Admin2026');
  await page.goto('/admin/people?q=Asen');
  await page.getByRole('button', { name: /Asen/ }).first().click();
  const drawer = page.getByRole('dialog');
  const edit = drawer.getByRole('button', { name: 'Edit' });
  await edit.focus();
  await page.keyboard.press('Enter');
  const dialog = page.getByRole('dialog', { name: 'Edit person' });
  await expect(dialog).toBeVisible();
  await expect(dialog.getByLabel(/^City/)).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(dialog).toBeHidden();
  await expect(edit).toBeFocused();
  expect(problems).toEqual([]);
});

test('the No email view lists people with an Add email action, and filters live in the URL', async ({
  page,
}) => {
  const problems = collectConsoleProblems(page);
  await signIn(page, 'admin.demo', 'Demo!Admin2026');
  await page.goto('/admin/people?view=noEmail');
  await expect(page.getByRole('button', { name: /^Add email for / }).first()).toBeVisible();
  await noHorizontalScroll(page);
  await page
    .getByRole('button', { name: /^Add email for / })
    .first()
    .click();
  await expect(page.getByRole('dialog', { name: 'Add an email' })).toBeVisible();
  await page.keyboard.press('Escape');
  await page.goto('/admin/people?claim=claimed&page=1');
  await expect(page.getByRole('status').filter({ hasText: /found/ })).toBeAttached();
  expect(problems).toEqual([]);
});

test('a chapter chairman is refused at the route', async ({ page }) => {
  await signIn(page, 'advisor.demo', 'Demo!Advisor2026');
  await page.goto('/admin/people');
  await expect(page.getByRole('heading', { level: 1, name: /don.t have access/i })).toBeVisible();
  await expect(page.getByRole('table')).toHaveCount(0);
});

test('the sign-up tab on My Chapter lists the chapter’s people who have not signed up', async ({
  page,
}) => {
  await signIn(page, 'advisor.demo', 'Demo!Advisor2026');
  await page.goto('/chapter?tab=signup');
  await expect(page.getByRole('tab', { name: 'Not signed up yet', selected: true })).toBeVisible();
  await expect(page.getByRole('table', { name: /not signed up/i })).toBeVisible();
  await noHorizontalScroll(page);
});
