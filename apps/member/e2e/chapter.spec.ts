import { expect, test, type Page } from '@playwright/test';

/**
 * My Chapter: details, leaders, the privacy-safe directory and the national chapter switcher.
 * The mock database lives in the tab's session storage.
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
  expect(await fits()).toBe(true);
  const size = page.viewportSize();
  await page.setViewportSize({ width: 320, height: size?.height ?? 844 });
  expect(await fits()).toBe(true);
  await page.setViewportSize(size ?? { width: 390, height: 844 });
}

test('a member opens My Chapter, sees the directory and searches without any email', async ({
  page,
}) => {
  const problems = collectConsoleProblems(page);
  await signIn(page, 'member.demo', 'Demo!Member2026');
  const nav = page
    .getByRole('navigation')
    .getByRole('link', { name: /Chapter/ })
    .filter({ visible: true })
    .first();
  await nav.click();
  await expect(page).toHaveURL(/\/chapter$/);
  await expect(page.getByRole('heading', { level: 1, name: 'Sveta Sofia Chapter' })).toBeVisible();
  await expect(page.getByRole('combobox', { name: 'Chapter' })).toHaveCount(0);
  await expect(page.getByRole('heading', { level: 2, name: 'Directory' })).toBeVisible();
  await noHorizontalScroll(page);

  await page.getByRole('searchbox', { name: 'Search the directory' }).fill('Iliev');
  await expect(page.getByText('1 person listed')).toBeVisible();
  await expect(page.getByRole('main')).toContainText('Daniel Iliev');
  await expect(page.getByRole('main')).not.toContainText('@');
  await expect(page.getByRole('button', { name: /message/i })).toHaveCount(0);
  expect(problems).toEqual([]);
});

test('a parent has no My Chapter entry and is denied at the route', async ({ page }) => {
  const problems = collectConsoleProblems(page);
  await signIn(page, 'parent.demo', 'Demo!Parent2026');
  await expect(
    page
      .getByRole('navigation')
      .getByRole('link', { name: /Chapter/ })
      .filter({ visible: true }),
  ).toHaveCount(0);
  await page.goto('/chapter');
  await expect(
    page.getByRole('heading', { level: 1, name: "You don't have access to this page" }),
  ).toBeVisible();
  expect(problems).toEqual([]);
});

test('the national coordinator switches chapter, and the choice survives a reload', async ({
  page,
}) => {
  const problems = collectConsoleProblems(page);
  await signIn(page, 'national.officer.demo', 'Demo!National2026');
  await page.goto('/chapter');
  const heading = page.getByRole('heading', { level: 1 });
  await expect(heading).toContainText('Kapitan Petko');
  const switcher = page.getByRole('combobox', { name: 'Chapter' });
  await expect(switcher).toBeVisible();
  await switcher.click();
  await expect(page.getByRole('option')).toHaveCount(5);
  await page.getByRole('option', { name: /Anastasia/ }).click();
  await expect(heading).toContainText('Sveta Anastasia');
  await expect(page).toHaveURL(/\/chapter\?c=ch-4$/);
  await expect(page.getByText('Posts awaiting approval')).toBeVisible();
  await page.reload();
  await expect(page.getByRole('heading', { level: 1 })).toContainText('Sveta Anastasia');
  await expect(page.getByRole('link', { name: 'Open roster' })).toHaveCount(0);
  await noHorizontalScroll(page);
  expect(problems).toEqual([]);
});

test('the Bulgarian toggle shows the Bulgarian name and meeting schedule', async ({ page }) => {
  const problems = collectConsoleProblems(page);
  await signIn(page, 'member.demo', 'Demo!Member2026');
  await page.goto('/more');
  await page.getByRole('radio', { name: /Български/ }).click();
  await page.goto('/chapter');
  await expect(page.getByRole('heading', { level: 1, name: 'Обител „Света София“' })).toBeVisible();
  await expect(page.getByText('Всяка втора и четвърта събота, 11:00–13:00 ч.')).toBeVisible();
  await noHorizontalScroll(page);
  expect(problems).toEqual([]);
});
