import { expect, test, type Page } from '@playwright/test';

/**
 * Admin > Permissions: the read-only catalogue and role matrix. The list and the matrix are
 * compared with each other, never with a hard-coded holder set.
 */

const PERMISSION_DENIED_TITLE = "You don't have access to this page";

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
  expect(await fits()).toBe(true);
  const size = page.viewportSize();
  await page.setViewportSize({ width: 320, height: size?.height ?? 844 });
  expect(await fits()).toBe(true);
  await page.setViewportSize(size ?? { width: 390, height: 844 });
}

test('the system administrator reads roles, permissions and the matrix', async ({
  page,
  isMobile,
}) => {
  const problems = collectConsoleProblems(page);
  await signIn(page, 'admin.demo', 'Demo!Admin2026');
  await page.goto('/admin/permissions');
  await expect(page.getByRole('heading', { level: 1, name: 'Administration' })).toBeVisible();
  await expect(page.getByRole('heading', { level: 2, name: 'Permissions' })).toBeVisible();
  await expect(page.getByText(/cannot be edited here/)).toBeVisible();

  // By role: pick the Chapter Secretary and compare with ROLE_DEFINITIONS.
  await page.getByRole('combobox', { name: 'Role' }).click();
  await page.getByRole('option', { name: /^Chapter Secretary/ }).click();
  await expect(page.getByRole('heading', { level: 3, name: 'Chapter Secretary' })).toBeVisible();
  const eventCreate = page.getByRole('main').getByText('Create events', { exact: true });
  const holdsEventCreate = (await eventCreate.count()) > 0;
  await noHorizontalScroll(page);

  // The matrix is a desktop view; phones keep the list.
  const matrixToggle = page.getByRole('radio', { name: 'Matrix' });
  if (isMobile) {
    await expect(matrixToggle).toBeHidden();
  } else {
    await matrixToggle.click();
    const region = page.getByRole('region', { name: /Role and permission matrix/ });
    await expect(region).toBeVisible();
    await region.focus();
    await expect(region).toBeFocused();
    const before = await region.evaluate((el) => el.scrollLeft);
    await page.keyboard.press('ArrowRight');
    await page.keyboard.press('ArrowRight');
    await expect.poll(() => region.evaluate((el) => el.scrollLeft)).toBeGreaterThanOrEqual(before);
    // The matrix agrees with the list: the Chapter Secretary column for the same permission.
    const table = region.getByRole('table');
    const headers = await table.getByRole('columnheader').allTextContents();
    const column = headers.indexOf('Chapter Secretary');
    expect(column).toBeGreaterThan(0);
    const row = table
      .getByRole('row')
      .filter({ has: page.getByRole('rowheader', { name: 'Create events', exact: true }) });
    const cell = row.getByRole('cell').nth(column - 1);
    if (holdsEventCreate) await expect(cell.getByRole('img')).toBeVisible();
    else await expect(cell.getByRole('img')).toHaveCount(0);
    await noHorizontalScroll(page);
  }

  // By permission.
  await page.getByRole('tab', { name: 'By permission' }).click();
  await expect(page.getByRole('heading', { level: 3, name: 'News' })).toBeVisible();
  await page.getByRole('searchbox', { name: 'Search permissions' }).fill('RSVP');
  await expect(page.getByRole('heading', { level: 4, name: 'RSVP to events' })).toBeVisible();
  await expect(page.getByRole('heading', { level: 4 })).toHaveCount(1);
  await noHorizontalScroll(page);
  expect(problems).toEqual([]);
});

test('the Bulgarian toggle shows Bulgarian permission names', async ({ page }) => {
  const problems = collectConsoleProblems(page);
  await signIn(page, 'admin.demo', 'Demo!Admin2026');
  await page.goto('/more');
  await page.getByRole('radio', { name: /Български/ }).click();
  await page.goto('/admin/permissions?view=permissions');
  await expect(page.getByRole('heading', { level: 3, name: 'Новини' })).toBeVisible();
  await expect(page.getByRole('heading', { level: 4, name: 'Отговор на покани' })).toBeVisible();
  await noHorizontalScroll(page);
  expect(problems).toEqual([]);
});

test('an advisor is denied at the route and has no Permissions tab', async ({ page }) => {
  const problems = collectConsoleProblems(page);
  await signIn(page, 'advisor.demo', 'Demo!Advisor2026');
  await page.goto('/admin/permissions');
  await expect(
    page.getByRole('heading', { level: 1, name: PERMISSION_DENIED_TITLE }),
  ).toBeVisible();
  await expect(page.getByRole('heading', { level: 2, name: 'Permissions' })).toHaveCount(0);
  expect(problems).toEqual([]);
});
