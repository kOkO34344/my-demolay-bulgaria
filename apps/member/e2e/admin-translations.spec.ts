import { expect, test, type Page } from '@playwright/test';

/**
 * Translation queue (M2c.3): the sysadmin works the queue, edits and reviews a language; the National
 * Coordinator edits but may not review its own text (four-eyes); an officer is denied. The mock
 * database lives in the tab's session storage, so a reload keeps the changes.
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

async function expectNoHorizontalScroll(page: Page) {
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  expect(overflow).toBeLessThanOrEqual(0);
}

const ADMIN = ['admin.demo', 'Demo!Admin2026'] as const;
const COORDINATOR = ['national.officer.demo', 'Demo!National2026'] as const;
const OFFICER = ['officer.demo', 'Demo!Officer2026'] as const;

const EVENT_TITLE = 'Christmas charity bazaar';
const BG = {
  title: 'Коледен благотворителен базар',
  summary: 'Помогнете ни в събота.',
  description: 'Събираме подаръци и сладкиши за местния приют.',
};

async function openQueue(page: Page) {
  await page.goto('/admin/translations');
  await expect(page.getByRole('heading', { level: 2, name: 'Translations' })).toBeVisible();
}

/** Opens the bazaar event with the keyboard: focus the row button, press Enter. */
async function openEvent(page: Page) {
  const opener = page.getByRole('button', { name: EVENT_TITLE, exact: true });
  await opener.focus();
  await page.keyboard.press('Enter');
  const drawer = page.getByRole('dialog', { name: EVENT_TITLE });
  await expect(drawer).toBeVisible();
  return { opener, drawer };
}

async function writeBulgarian(drawer: ReturnType<Page['getByRole']>) {
  await drawer.getByRole('textbox', { name: /^Title/ }).fill(BG.title);
  await drawer.getByRole('textbox', { name: /^Summary/ }).fill(BG.summary);
  await drawer.getByRole('textbox', { name: /^Description/ }).fill(BG.description);
}

test('the sysadmin filters to events, edits, saves, reloads and marks reviewed', async ({
  page,
}) => {
  const problems = collectConsoleProblems(page);
  await signIn(page, ...ADMIN);
  await openQueue(page);
  await expect(page.getByRole('status').filter({ hasText: /\d+ items/ })).toBeVisible();

  await page.getByRole('combobox', { name: 'Item type' }).click();
  await page.getByRole('option', { name: 'Event' }).click();
  await expect(page).toHaveURL(/type=event/);

  const { opener, drawer } = await openEvent(page);
  await expect(page).toHaveURL(/task=event/);
  // The Bulgarian text is missing, so it opens for editing with English next to it.
  await expect(drawer.getByRole('region', { name: 'English version, read only' })).toBeVisible();
  // Escape closes the drawer and focus returns to the row; Enter opens it again.
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(opener).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(drawer).toBeVisible();
  await writeBulgarian(drawer);
  await drawer.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(page.getByText('Translation saved. It now needs review.')).toBeVisible();

  await page.reload();
  const reopened = page.getByRole('dialog', { name: EVENT_TITLE });
  await expect(reopened).toBeVisible();
  await reopened.getByRole('tab', { name: 'Bulgarian' }).click();
  await expect(reopened.getByRole('textbox', { name: /^Title/ })).toHaveValue(BG.title);

  await reopened.getByRole('button', { name: 'Mark reviewed', exact: true }).click();
  await expect(page.getByText('Marked as reviewed.')).toBeVisible();
  await expect(reopened.getByRole('button', { name: 'Mark reviewed', exact: true })).toHaveCount(0);

  expect(problems).toEqual([]);
});

test('Bulgarian translates the labels and the reference text carries its language', async ({
  page,
}) => {
  const problems = collectConsoleProblems(page);
  await signIn(page, ...ADMIN);
  await page.goto('/more');
  await page
    .getByRole('radio', { name: /Български/ })
    .first()
    .click();
  await expect(page.locator('html')).toHaveAttribute('lang', 'bg');
  await page.goto('/admin/translations');
  await expect(page.getByRole('heading', { level: 2, name: 'Преводи' })).toBeVisible();
  await page.goto('/admin/translations?task=event:ev-ch1-draft-bazaar');
  const drawer = page.getByRole('dialog');
  await expect(drawer.getByRole('button', { name: 'Запази', exact: true })).toBeVisible();
  const reference = drawer.getByRole('region', { name: /само за четене/ });
  await expect(reference).toBeVisible();
  await expect(reference.locator('[lang="en"]').first()).toBeVisible();
  expect(problems).toEqual([]);
});

test('the National Coordinator edits but may not review its own text', async ({ page }) => {
  const problems = collectConsoleProblems(page);
  await signIn(page, ...COORDINATOR);
  await openQueue(page);
  const { drawer } = await openEvent(page);
  await writeBulgarian(drawer);
  await drawer.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(page.getByText('Translation saved. It now needs review.')).toBeVisible();
  await expect(drawer.getByRole('button', { name: 'Mark reviewed', exact: true })).toHaveCount(0);
  await expect(drawer.getByRole('button', { name: 'Save and mark reviewed' })).toBeVisible();
  expect(problems).toEqual([]);
});

test('an officer is denied at the translation queue', async ({ page }) => {
  const problems = collectConsoleProblems(page);
  await signIn(page, ...OFFICER);
  await page.goto('/admin/translations');
  await expect(
    page.getByRole('heading', { level: 1, name: "You don't have access to this page" }),
  ).toBeVisible();
  expect(problems).toEqual([]);
});

test('the queue and the editor do not scroll sideways at 390 and 320 px', async ({ page }) => {
  const problems = collectConsoleProblems(page);
  await signIn(page, ...ADMIN);
  for (const width of [390, 320]) {
    await page.setViewportSize({ width, height: 800 });
    await openQueue(page);
    await expectNoHorizontalScroll(page);
    await page.goto('/admin/translations?task=event:ev-ch1-draft-bazaar');
    await expect(page.getByRole('dialog', { name: EVENT_TITLE })).toBeVisible();
    await expectNoHorizontalScroll(page);
  }
  expect(problems).toEqual([]);
});
