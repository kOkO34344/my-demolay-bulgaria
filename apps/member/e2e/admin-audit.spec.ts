import { expect, test, type Locator, type Page } from '@playwright/test';

/**
 * M2c.1: the audit log at /admin/audit. Filters, the entry drawer (keyboard), the CSV export, the
 * Bulgarian toggle, and the personas that are denied. Every test starts from the seeded store.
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
}

const focusIsInside = (overlay: Locator) =>
  overlay.evaluate((element) => element.contains(document.activeElement));

async function expectFocusTrapped(page: Page, overlay: Locator, presses = 12) {
  await expect.poll(() => focusIsInside(overlay)).toBe(true);
  for (let i = 0; i < presses; i++) {
    await page.keyboard.press(i % 5 === 4 ? 'Shift+Tab' : 'Tab');
    expect(await focusIsInside(overlay)).toBe(true);
  }
}

const ADMIN = ['admin.demo', 'Demo!Admin2026'] as const;
const COUNT = /^\d+ entr(y|ies) found$/;

/** Opens the Audit tab from the administration section. */
async function openAudit(page: Page) {
  await page.goto('/admin');
  await page.getByRole('link', { name: 'Audit log', exact: true }).click();
  await expect(page).toHaveURL(/\/admin\/audit/);
  await expect(page.getByRole('status').filter({ hasText: COUNT })).toBeVisible();
}

test('admin: filters change the count, an entry opens by keyboard and Escape returns focus', async ({
  page,
}) => {
  const problems = collectConsoleProblems(page);
  await signIn(page, ...ADMIN);
  await openAudit(page);
  const status = page.getByRole('status').filter({ hasText: COUNT });
  const before = await status.innerText();

  await page.getByLabel('Action', { exact: true }).click();
  await page.getByRole('option', { name: 'All: Announcements' }).click();
  await expect(page).toHaveURL(/action=post/);
  await expect(status).not.toHaveText(before);

  await page.getByLabel('Chapter', { exact: true }).click();
  await page.getByRole('option', { name: 'National' }).click();
  await expect(page).toHaveURL(/chapter=national/);

  await page.getByRole('button', { name: 'Clear filters' }).click();
  await expect(status).toHaveText(before);

  const row = page
    .getByRole('table', { name: 'Audit log entries' })
    .getByRole('button', { name: /^\d{1,2} \w{3} \d{4}/ })
    .first();
  await row.focus();
  await page.keyboard.press('Enter');
  const drawer = page.getByRole('dialog', { name: 'Audit entry' });
  await expect(drawer).toBeVisible();
  await expect(page).toHaveURL(/entry=/);
  await expectFocusTrapped(page, drawer);

  await page.keyboard.press('Escape');
  await expect(drawer).toBeHidden();
  await expect(page).not.toHaveURL(/entry=/);
  await expect(row).toBeFocused();
  expect(problems).toEqual([]);
});

test('admin: the export confirms by keyboard, downloads a CSV and is itself audited', async ({
  page,
}) => {
  const problems = collectConsoleProblems(page);
  await signIn(page, ...ADMIN);
  await openAudit(page);

  const exportButton = page.getByRole('button', { name: 'Export CSV' });
  await exportButton.focus();
  await page.keyboard.press('Enter');
  const dialog = page.getByRole('alertdialog');
  await expect(dialog).toBeVisible();
  await expectFocusTrapped(page, dialog, 6);

  const download = page.waitForEvent('download');
  await dialog.getByRole('button', { name: 'Export', exact: true }).click();
  const file = await download;
  expect(file.suggestedFilename()).toMatch(/^audit-\d{4}-\d{2}-\d{2}\.csv$/);
  const stream = await file.createReadStream();
  const chunks: Buffer[] = [];
  for await (const chunk of stream) chunks.push(chunk as Buffer);
  const text = Buffer.concat(chunks).toString('utf8');
  expect(text.startsWith('﻿')).toBe(true);
  expect(text.split('\r\n')[0]).toContain('id');

  await expect(dialog).toBeHidden();
  await expect(page.getByText(/^Exported \d+ entries$/).first()).toBeVisible();
  await expect(page.getByText('Exported the audit log').first()).toBeVisible();
  await noHorizontalScroll(page);
  expect(problems).toEqual([]);
});

test('the Bulgarian toggle translates the action labels and the filters', async ({ page }) => {
  const problems = collectConsoleProblems(page);
  await signIn(page, ...ADMIN);
  await page.goto('/more');
  await page.getByRole('radio', { name: /Български/ }).click();
  await page.goto('/admin/audit');
  await expect(page.getByRole('status').filter({ hasText: /Намерен/ })).toBeVisible();
  await expect(page.getByLabel('От дата')).toBeVisible();
  await expect(page.getByText('Action', { exact: true })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Експорт в CSV' })).toBeVisible();
  expect(problems).toEqual([]);
});

for (const who of [
  ['advisor.demo', 'Demo!Advisor2026'],
  ['national.officer.demo', 'Demo!National2026'],
] as const) {
  test(`${who[0]} is denied at /admin/audit and has no Audit tab`, async ({ page }) => {
    await signIn(page, who[0], who[1]);
    await page.goto('/admin/audit');
    await expect(page.getByRole('heading', { level: 1, name: /have access/ })).toBeVisible();
    await page.goto('/admin');
    await expect(page.getByRole('link', { name: 'Audit log', exact: true })).toHaveCount(0);
  });
}

test('admin: no horizontal scroll and the date input is not hidden behind the bottom bar', async ({
  page,
}) => {
  const problems = collectConsoleProblems(page);
  await signIn(page, ...ADMIN);
  for (const width of [390, 320]) {
    await page.setViewportSize({ width, height: 700 });
    await openAudit(page);
    await noHorizontalScroll(page);
  }
  const from = page.getByLabel('From date');
  await from.focus();
  await from.scrollIntoViewIfNeeded();
  const box = await from.boundingBox();
  const viewport = page.viewportSize();
  expect(box).not.toBeNull();
  expect(box!.y + box!.height).toBeLessThanOrEqual(viewport!.height - 56);
  expect(problems).toEqual([]);
});
