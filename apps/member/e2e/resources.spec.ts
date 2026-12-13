import { expect, test, type Page } from '@playwright/test';

/**
 * Documents and rituals: a member browses, searches and downloads (a demo toast, nothing is
 * transferred); the Secretary adds, edits, archives and restores a chapter document; the member then
 * finds it through the "New resource" notification. The mock database lives in the tab's session
 * storage, so it survives signing out and in again.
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

async function signOut(page: Page) {
  await page.goto('/more');
  await page.getByRole('main').getByRole('button', { name: 'Sign out' }).click();
  await expect(page).toHaveURL(/\/login$/);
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

const title = 'Board games rota';

test('a member browses the library, searches and downloads, without a manage button', async ({
  page,
}) => {
  const problems = collectConsoleProblems(page);
  await signIn(page, 'member.demo', 'Demo!Member2026');
  await page.goto('/resources');

  await expect(page.getByRole('heading', { level: 1, name: 'Resources' })).toBeVisible();
  await expect(page.getByRole('heading', { level: 2, name: 'New Members' })).toBeVisible();
  const rituals = page.getByRole('heading', { level: 2, name: 'Rituals' });
  await expect(rituals).toBeVisible();
  await expect(page.getByText('Restricted', { exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: 'New resource' })).toHaveCount(0);
  await expect(page.getByRole('switch', { name: 'Show archived' })).toHaveCount(0);
  await noHorizontalScroll(page);

  await page.getByRole('searchbox', { name: 'Search resources' }).fill('welcome');
  await expect(page).toHaveURL(/q=welcome/);
  await expect(
    page.getByRole('heading', { level: 3, name: 'Sveta Sofia welcome pack' }),
  ).toBeVisible();
  await expect(page.getByRole('heading', { level: 3 })).toHaveCount(2);

  await page.getByRole('button', { name: /^Download New member welcome guide/ }).click();
  await expect(page.getByText('Demo download: nothing was transferred.')).toBeVisible();
  expect(problems).toEqual([]);
});

test('a Secretary adds, edits, archives and restores a document; a member finds it from the notification', async ({
  page,
}, testInfo) => {
  const problems = collectConsoleProblems(page);
  await signIn(page, 'officer.demo', 'Demo!Officer2026');
  await page.goto('/resources');
  await page.getByRole('button', { name: 'New resource' }).click();

  const dialog = page.getByRole('dialog', { name: 'New resource' });
  await expect(dialog).toBeVisible();
  const titles = dialog.getByRole('textbox', { name: /^Title/ });
  await titles.nth(0).fill(title);
  await titles.nth(1).fill('График за настолни игри');
  await dialog.getByRole('combobox', { name: /^Category/ }).click();
  await page.getByRole('option', { name: 'Meetings' }).click();
  await dialog.getByRole('combobox', { name: /^Language of the file/ }).click();
  await page.getByRole('option', { name: 'English and Bulgarian' }).click();
  await dialog.locator('input[type="file"]').setInputFiles({
    name: 'board-games-rota.pdf',
    mimeType: 'application/pdf',
    buffer: Buffer.from('demo'),
  });
  // The last field is reachable and not hidden behind the fixed bottom bar.
  const add = dialog.getByRole('button', { name: 'Add resource' });
  await add.scrollIntoViewIfNeeded();
  await expect(add).toBeInViewport();
  await dialog.getByRole('textbox', { name: /^Version/ }).focus();
  await expect(dialog.getByRole('textbox', { name: /^Version/ })).toBeInViewport();
  await add.click();
  await expect(page.getByText('Resource added.')).toBeVisible();

  const card = page
    .getByRole('heading', { level: 3, name: title })
    .locator('xpath=ancestor::article');
  await expect(card).toBeVisible();
  await card.getByRole('button', { name: `Edit ${title}` }).click();
  const edit = page.getByRole('dialog', { name: 'Edit resource' });
  const version = edit.getByRole('textbox', { name: /^Version/ });
  await version.fill('1.1');
  await edit.getByRole('button', { name: 'Save' }).click();
  await expect(page.getByText('Resource saved.')).toBeVisible();
  await expect(card.getByText('1.1', { exact: true })).toBeVisible();

  await card.getByRole('button', { name: `Archive ${title}` }).click();
  await page
    .getByRole('alertdialog', { name: 'Archive this resource?' })
    .getByRole('button', { name: 'Archive' })
    .click();
  await expect(page.getByText('Resource archived.')).toBeVisible();
  await expect(page.getByRole('heading', { level: 3, name: title })).toHaveCount(0);

  await page.getByRole('switch', { name: 'Show archived' }).click();
  await expect(page).toHaveURL(/archived=1/);
  await page.getByRole('button', { name: `Restore ${title}` }).click();
  await page
    .getByRole('alertdialog', { name: 'Restore this resource?' })
    .getByRole('button', { name: 'Restore' })
    .click();
  await expect(page.getByText('Resource restored.')).toBeVisible();
  await signOut(page);

  await signIn(page, 'member.demo', 'Demo!Member2026');
  if (testInfo.project.name === 'desktop') {
    await page.getByRole('button', { name: /^Notifications/ }).click();
    // The popover is still animating when Playwright checks for stability; dispatch the click.
    await page
      .getByRole('link', { name: new RegExp(`New resource: ${title}`) })
      .dispatchEvent('click');
  } else {
    // On phones the bell opens the notification centre (another screen); use the link it carries.
    await page.goto(`/resources?q=${encodeURIComponent(title)}`);
  }
  await expect(page).toHaveURL(/\/resources\?q=/);
  await expect(page.getByRole('heading', { level: 3, name: title })).toBeVisible();
  expect(problems).toEqual([]);
});

test('a parent sees the rituals and no manage controls', async ({ page }) => {
  const problems = collectConsoleProblems(page);
  await signIn(page, 'parent.demo', 'Demo!Parent2026');
  await page.goto('/resources');
  await expect(page.getByRole('heading', { level: 2, name: 'Rituals' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'New resource' })).toHaveCount(0);
  await expect(page.getByRole('button', { name: /^Edit / })).toHaveCount(0);
  await expect(page.getByRole('button', { name: /^Archive / })).toHaveCount(0);
  expect(problems).toEqual([]);
});

test('a deep link keeps its filters when the language changes', async ({ page }) => {
  const problems = collectConsoleProblems(page);
  await signIn(page, 'member.demo', 'Demo!Member2026');
  await page.goto('/resources?category=forms&q=attendance');
  await expect(
    page.getByRole('heading', { level: 3, name: 'Printable attendance sheet' }),
  ).toBeVisible();
  await expect(page.getByRole('heading', { level: 3 })).toHaveCount(1);

  const bulgarian = page.getByRole('radio', { name: /Български/ }).first();
  if (!(await bulgarian.isVisible())) {
    // On phones the language switch lives on the More page.
    await page.goto('/more');
  }
  await bulgarian.click();
  if (!page.url().includes('/resources')) await page.goBack();
  await expect(page.getByRole('heading', { level: 1, name: 'Ресурси' })).toBeVisible();
  await expect(page).toHaveURL(/category=forms/);
  await expect(page).toHaveURL(/q=attendance/);
  await expect(page.getByRole('searchbox', { name: 'Търсене в ресурсите' })).toHaveValue(
    'attendance',
  );
  expect(problems).toEqual([]);
});

test('a signed-out visit goes to the login page and back', async ({ page }) => {
  await page.goto('/resources');
  await expect(page).toHaveURL(/\/login\?redirect=%2Fresources$/);
});
