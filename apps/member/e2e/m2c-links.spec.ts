import { readFileSync } from 'node:fs';

import { expect, test, type Page } from '@playwright/test';

/**
 * M2c cross-screen links (written with M2c.8 because it sees every admin route): every admin tab
 * opens for the system administrator, the seeded admin notification links land on real screens and
 * are links only where the persona may open them, the tabs and denials of each persona, and the
 * paths that cross screens (an import changes a role, an assigned role reaches the audit log).
 */

const ADMIN = ['admin.demo', 'Demo!Admin2026'] as const;
const DENIED = "You don't have access to this page";
const SECTIONS = [
  'members',
  'chapters',
  'content',
  'events',
  'roles',
  'permissions',
  'mappings',
  'translations',
  'audit',
  'sync',
  'people',
  'waves',
] as const;

const PERSONAS = [
  { username: 'member.demo', password: 'Demo!Member2026' },
  { username: 'parent.demo', password: 'Demo!Parent2026' },
  { username: 'officer.demo', password: 'Demo!Officer2026' },
  { username: 'advisor.demo', password: 'Demo!Advisor2026' },
  { username: 'treasurer.demo', password: 'Demo!Treasurer2026' },
  { username: 'national.officer.demo', password: 'Demo!National2026' },
  { username: 'admin.demo', password: 'Demo!Admin2026' },
] as const;
const passwordOf = (username: string) =>
  PERSONAS.find((persona) => persona.username === username)?.password ?? '';

function collectConsoleProblems(page: Page): string[] {
  const problems: string[] = [];
  page.on('console', (message) => {
    if (message.type() === 'error' || message.type() === 'warning')
      problems.push(`${message.type()}: ${message.text()}`);
  });
  page.on('pageerror', (error) => problems.push(`pageerror: ${error.message}`));
  return problems;
}

async function signIn(page: Page, username: string, password = passwordOf(username)) {
  await page.goto('/login');
  await page.getByLabel('Username').fill(username);
  await page.getByRole('textbox', { name: 'Password' }).fill(password);
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page).toHaveURL(/\/$/);
}

async function adminLinksInNotifications(page: Page): Promise<string[]> {
  await page.goto('/notifications');
  await expect(page.getByRole('heading', { level: 1, name: 'Notifications' })).toBeVisible();
  const hrefs = await page
    .getByRole('list', { name: 'Your notifications' })
    .getByRole('link')
    .evaluateAll((links) => links.map((link) => link.getAttribute('href') ?? ''));
  return [...new Set(hrefs.filter((href) => href.startsWith('/admin/')))];
}

test('every admin tab opens for the system administrator', async ({ page }) => {
  const problems = collectConsoleProblems(page);
  await signIn(page, ...ADMIN);
  for (const section of SECTIONS) {
    await page.goto(`/admin/${section}`);
    await expect(page.locator('h1').first()).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Page not found' })).toHaveCount(0);
    await expect(page.getByText(DENIED)).toHaveCount(0);
  }
  await page.goto('/admin');
  await expect(page).toHaveURL(/\/admin\/members$/);
  expect(problems).toEqual([]);
});

test('the seeded admin notification links land on real screens', async ({ page }) => {
  const problems = collectConsoleProblems(page);
  await signIn(page, ...ADMIN);
  const links = await adminLinksInNotifications(page);
  for (const section of ['sync', 'permissions', 'mappings', 'chapters']) {
    expect(links).toContain(`/admin/${section}`);
  }
  for (const href of links) {
    await page.goto('/notifications');
    await page
      .getByRole('list', { name: 'Your notifications' })
      .locator(`a[href="${href}"]`)
      .first()
      .click();
    await expect(page).toHaveURL(new RegExp(`${href}$`));
    await expect(page.locator('h1').first()).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Page not found' })).toHaveCount(0);
    await expect(page.getByText(DENIED)).toHaveCount(0);
  }
  expect(problems).toEqual([]);
});

for (const persona of PERSONAS) {
  test(`${persona.username}: a notification is a link into Administration only when the page opens`, async ({
    page,
  }) => {
    const problems = collectConsoleProblems(page);
    await signIn(page, persona.username);
    for (const href of await adminLinksInNotifications(page)) {
      await page.goto(href);
      await expect(page.locator('h1').first()).toBeVisible();
      await expect(page.getByText(DENIED)).toHaveCount(0);
    }
    expect(problems).toEqual([]);
  });
}

test('advisor.demo sees Administration with the Roles tab only', async ({ page }) => {
  const problems = collectConsoleProblems(page);
  await signIn(page, 'advisor.demo');
  await page.goto('/admin');
  await expect(page).toHaveURL(/\/admin\/roles$/);
  await expect(page.getByRole('heading', { level: 1, name: 'Administration' })).toBeVisible();
  const tabs = page.getByRole('navigation', { name: /sections/i });
  await expect(tabs.getByRole('link')).toHaveText(['Roles']);
  for (const section of SECTIONS.filter((s) => s !== 'roles')) {
    await page.goto(`/admin/${section}`);
    await expect(page.getByText(DENIED)).toBeVisible();
  }
  expect(problems).toEqual([]);
});

test('national.officer.demo sees the Roles and Translations tabs', async ({ page }) => {
  const problems = collectConsoleProblems(page);
  await signIn(page, 'national.officer.demo');
  await page.goto('/admin');
  await expect(page).toHaveURL(/\/admin\/roles$/);
  const tabs = page.getByRole('navigation', { name: /sections/i });
  await expect(tabs.getByRole('link')).toHaveText(['Roles', 'Translations']);
  await page.goto('/admin/translations');
  await expect(page.locator('h1').first()).toBeVisible();
  await expect(page.getByText(DENIED)).toHaveCount(0);
  for (const section of SECTIONS.filter((s) => s !== 'roles' && s !== 'translations')) {
    await page.goto(`/admin/${section}`);
    await expect(page.getByText(DENIED)).toBeVisible();
  }
  expect(problems).toEqual([]);
});

for (const username of ['officer.demo', 'treasurer.demo', 'member.demo', 'parent.demo']) {
  test(`${username}: denied at /admin and every section, no Administration item`, async ({
    page,
  }) => {
    const problems = collectConsoleProblems(page);
    await signIn(page, username);
    for (const path of ['/admin', ...SECTIONS.map((s) => `/admin/${s}`)]) {
      await page.goto(path);
      await expect(page.getByText(DENIED)).toBeVisible();
    }
    // The breadcrumb of the denied page also says "Administration"; the navigation must not.
    await expect(
      page
        .locator('nav:not([aria-label="Breadcrumb"])')
        .getByRole('link', { name: 'Administration' }),
    ).toHaveCount(0);
    expect(problems).toEqual([]);
  });
}

test('an import with a position change shows on Roles, and an assigned role reaches the audit log', async ({
  page,
}) => {
  const problems = collectConsoleProblems(page);
  await signIn(page, ...ADMIN);

  // The sample import moves Daniel Iliev from Master Councillor to Junior Councillor.
  await page.goto('/admin/sync');
  const [download] = await Promise.all([
    page.waitForEvent('download'),
    page.getByRole('button', { name: 'Download a fictional sample file' }).click(),
  ]);
  await page.getByLabel('Registry export file (CSV)').setInputFiles({
    name: download.suggestedFilename(),
    mimeType: 'text/csv',
    buffer: readFileSync(await download.path()),
  });
  await page.getByRole('button', { name: 'Upload and check' }).click();
  await expect(page.getByRole('heading', { name: 'Review the import' })).toBeVisible();
  await page.getByRole('button', { name: 'Apply', exact: true }).click();
  await page
    .getByRole('alertdialog', { name: 'Apply this import?' })
    .getByRole('button', { name: 'Apply', exact: true })
    .click();
  await expect(page.getByRole('heading', { name: 'Role changes' })).toBeVisible();

  await page.goto('/admin/roles');
  const row = page.getByRole('row').filter({ hasText: 'Daniel Iliev' });
  await expect(row).toContainText('Junior Councillor');
  await expect(row).toContainText('From position mapping');

  // A role assigned by hand reaches the audit log.
  await page.getByRole('button', { name: 'Assign role' }).click();
  const dialog = page.getByRole('dialog', { name: 'Assign a role' });
  await dialog.getByLabel('Member', { exact: true }).fill('Teodor Kirilov');
  await dialog
    .getByRole('list', { name: 'Member: matching members' })
    .getByRole('button', { name: /Teodor Kirilov/ })
    .click();
  await dialog.getByRole('combobox', { name: /^Role/ }).click();
  await page.getByRole('option', { name: 'Chapter Treasurer' }).click();
  await dialog.getByRole('combobox', { name: /^Chapter/ }).click();
  await page.getByRole('option', { name: 'Sveta Sofia Chapter' }).click();
  await dialog.getByLabel(/^Reason/).fill('Covers the Treasurer for the autumn term.');
  await dialog.getByRole('button', { name: 'Assign role', exact: true }).click();
  await expect(page.getByText('Role assigned')).toBeVisible();

  await page.goto('/admin/audit');
  await expect(page.getByRole('table').first()).toContainText('Teodor Kirilov');
  await expect(page.getByRole('table').first()).toContainText('Chapter Treasurer');
  expect(problems).toEqual([]);
});
