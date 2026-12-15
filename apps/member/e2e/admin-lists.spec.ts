import { expect, test, type Page } from '@playwright/test';

/** M2c.5: the admin index redirect and the cross-chapter members, content and events lists. */

const PASSWORDS: Record<string, string> = {
  'admin.demo': 'Demo!Admin2026',
  'national.officer.demo': 'Demo!National2026',
  'officer.demo': 'Demo!Officer2026',
};
const DENIED = "You don't have access to this page";

function collectConsoleProblems(page: Page): string[] {
  const problems: string[] = [];
  page.on('console', (message) => {
    if (message.type() === 'error' || message.type() === 'warning')
      problems.push(`${message.type()}: ${message.text()}`);
  });
  page.on('pageerror', (error) => problems.push(`pageerror: ${error.message}`));
  return problems;
}

async function signIn(page: Page, username: string) {
  await page.goto('/login');
  await page.getByLabel('Username').fill(username);
  await page.getByRole('textbox', { name: 'Password' }).fill(PASSWORDS[username] ?? '');
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page).toHaveURL(/\/$/);
}

async function expectNoHorizontalScroll(page: Page) {
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  expect(overflow).toBeLessThanOrEqual(0);
}

test('admin.demo: /admin lands on Members, filters by chapter and opens the member drawer', async ({
  page,
}) => {
  const problems = collectConsoleProblems(page);
  await signIn(page, 'admin.demo');
  await page.goto('/admin');
  await expect(page).toHaveURL(/\/admin\/members$/);
  await expect(page.getByRole('heading', { level: 1, name: 'Administration' })).toBeVisible();
  await expect(page.getByText('40 members')).toBeVisible();

  const chapter = page.getByRole('combobox', { name: 'Chapter' });
  await chapter.click();
  await page.getByRole('option').nth(4).click();
  await expect(page).toHaveURL(/chapter=ch-/);
  await expect(page.getByText('40 members')).toHaveCount(0);

  const link = page.getByRole('table').getByRole('link').first();
  await link.click();
  await expect(page).toHaveURL(/\/members\?member=/);
  await expect(page.getByRole('dialog')).toBeVisible();
  await page.goBack();
  await expect(page).toHaveURL(/\/admin\/members/);
  expect(problems).toEqual([]);
});

test('admin.demo: the content and events lists link to the existing screens', async ({ page }) => {
  const problems = collectConsoleProblems(page);
  await signIn(page, 'admin.demo');

  await page.goto('/admin/content');
  await expect(page.getByRole('table', { name: 'Posts of all chapters' })).toBeVisible();
  await page.getByRole('table').getByRole('link').first().click();
  await expect(page).toHaveURL(/\/content\/[^/]+\/edit$/);
  await expect(page.locator('h1').first()).toBeVisible();

  await page.goto('/admin/events');
  await expect(page.getByRole('table', { name: 'Events of all chapters' })).toBeVisible();
  await page.getByRole('table').getByRole('link').filter({ hasNotText: /^Edit/ }).first().click();
  await expect(page).toHaveURL(/\/events\/[^/]+$/);
  await expect(page.locator('h1').first()).toBeVisible();
  expect(problems).toEqual([]);
});

test('national.officer.demo: /admin lands on Roles with two tabs, Members is denied', async ({
  page,
}) => {
  const problems = collectConsoleProblems(page);
  await signIn(page, 'national.officer.demo');
  await page.goto('/admin');
  await expect(page).toHaveURL(/\/admin\/roles$/);
  const tabs = page.getByRole('navigation', { name: /sections/i });
  await expect(tabs.getByRole('link')).toHaveText(['Roles', 'Translations']);

  await page.goto('/admin/members');
  await expect(page.getByText(DENIED)).toBeVisible();
  expect(problems).toEqual([]);
});

test('officer.demo: /admin gives the permission-denied page and no Administration item', async ({
  page,
}) => {
  const problems = collectConsoleProblems(page);
  await signIn(page, 'officer.demo');
  await page.goto('/admin');
  await expect(page.getByText(DENIED)).toBeVisible();
  await expect(page.getByRole('link', { name: 'Administration' })).toHaveCount(0);
  expect(problems).toEqual([]);
});

for (const width of [390, 320]) {
  test(`the three lists do not scroll sideways at ${width}px`, async ({ page }) => {
    const problems = collectConsoleProblems(page);
    await page.setViewportSize({ width, height: 800 });
    await signIn(page, 'admin.demo');
    for (const section of ['members', 'content', 'events']) {
      await page.goto(`/admin/${section}`);
      await expect(page.getByRole('table').first()).toBeAttached();
      await expect(page.locator('main')).toBeVisible();
      await expectNoHorizontalScroll(page);
    }
    expect(problems).toEqual([]);
  });
}
