import { expect, test, type Page } from '@playwright/test';

/**
 * Position mappings: the system administrator creates the NAT_INSPECTOR mapping from the unmapped
 * panel by keyboard, re-applies the mappings, is guided to deactivate a mapping that is in use,
 * and sees the screen in Bulgarian; the advisor is denied. Every test starts from the seeded store.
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

async function chooseRole(page: Page, option: string) {
  const dialog = page.getByRole('dialog');
  await dialog.getByRole('combobox', { name: /^Role/ }).click();
  await page.getByRole('option', { name: option }).click();
}

test('the administrator creates the NAT_INSPECTOR mapping from the unmapped panel', async ({
  page,
}) => {
  const problems = collectConsoleProblems(page);
  await signIn(page, 'admin.demo', 'Demo!Admin2026');
  await page.goto('/admin');
  await page.getByRole('link', { name: 'Position mapping', exact: true }).first().click();
  await expect(page).toHaveURL(/\/admin\/mappings/);
  await expect(page.getByRole('heading', { level: 2, name: 'Position mappings' })).toBeVisible();
  await expect(page.getByRole('table').first()).toContainText('CH_SECRETARY');
  await expect(page.getByRole('table').first()).toContainText('CH_SENTINEL');
  await noHorizontalScroll(page);

  // Keyboard: the dialog traps focus and Escape returns it to the button that opened it.
  const create = page.getByRole('button', { name: 'Create a mapping for NAT_INSPECTOR' });
  await expect(create).toBeVisible();
  await create.focus();
  await page.keyboard.press('Enter');
  const dialog = page.getByRole('dialog', { name: 'New mapping' });
  await expect(dialog).toBeVisible();
  await expect(dialog.getByLabel(/^Position code/)).toHaveValue('NAT_INSPECTOR');
  await page.keyboard.press('Tab');
  await expect(dialog.locator(':focus')).toHaveCount(1);
  await page.keyboard.press('Escape');
  await expect(dialog).toBeHidden();
  await expect(create).toBeFocused();

  await create.click();
  await expect(dialog).toBeVisible();
  await chooseRole(page, 'National Coordinator');
  await expect(dialog.getByRole('combobox', { name: /^Scope level/ })).toContainText('National');
  await expect(dialog.getByText(/1 active person in the registry/)).toBeVisible();

  // The focused field in the long form stays clear of the action bar.
  const notes = dialog.getByLabel(/^Notes/);
  await notes.focus();
  const field = await notes.boundingBox();
  const bar = await dialog.getByRole('button', { name: 'Create', exact: true }).boundingBox();
  expect(field && bar && field.y + field.height <= bar.y).toBe(true);

  await dialog.getByRole('button', { name: 'Create', exact: true }).click();
  await expect(page.getByText('Mapping created')).toBeVisible();
  await expect(dialog).toBeHidden();
  await expect(page.getByRole('table').first()).toContainText('NAT_INSPECTOR');
  await expect(
    page.getByRole('button', { name: 'Create a mapping for NAT_INSPECTOR' }),
  ).toHaveCount(0);

  // Re-apply: the confirmation, then the number of changed roles.
  await page.getByRole('button', { name: 'Re-apply mappings' }).click();
  const confirm = page.getByRole('alertdialog', { name: 'Re-apply the mappings?' });
  await expect(confirm).toContainText('Manual roles are never touched');
  await confirm.getByRole('button', { name: 'Re-apply mappings' }).click();
  await expect(page.getByText('1 role changed')).toBeVisible();
  await noHorizontalScroll(page);
  expect(problems).toEqual([]);
});

test('a mapping in use is not deleted: the administrator is guided to deactivate it', async ({
  page,
}) => {
  const problems = collectConsoleProblems(page);
  await signIn(page, 'admin.demo', 'Demo!Admin2026');
  await page.goto('/admin/mappings');
  await page.getByRole('button', { name: 'Delete the mapping for CH_SECRETARY' }).click();
  await page.getByRole('alertdialog').getByRole('button', { name: 'Delete', exact: true }).click();
  const inUse = page.getByRole('alertdialog', { name: 'The mapping for CH_SECRETARY is in use' });
  await expect(inUse).toContainText('Deactivate it instead');
  await inUse.getByRole('button', { name: 'Deactivate instead' }).click();
  await expect(page.getByText('Mapping deactivated')).toBeVisible();

  await page.goto('/admin/mappings?active=1');
  await expect(page.getByRole('table').first()).not.toContainText('CH_SECRETARY');
  expect(problems).toEqual([]);
});

test('the screen shows in Bulgarian', async ({ page }) => {
  const problems = collectConsoleProblems(page);
  await signIn(page, 'admin.demo', 'Demo!Admin2026');
  await page.goto('/more');
  await page.getByRole('radio', { name: /Български/ }).click();
  await page.goto('/admin/mappings');
  await expect(
    page.getByRole('heading', { level: 2, name: 'Съответствия на длъжности' }),
  ).toBeVisible();
  await page.getByRole('button', { name: 'Ново съответствие' }).click();
  const dialog = page.getByRole('dialog', { name: 'Ново съответствие' });
  await expect(dialog.getByLabel(/^Код на длъжност/)).toBeVisible();
  await dialog.getByLabel(/^Код на длъжност/).fill('NAT_INSPECTOR');
  await expect(dialog.getByText(/активен човек в регистъра/)).toBeVisible();
  await noHorizontalScroll(page);
  expect(problems).toEqual([]);
});

test('the advisor is denied the Mappings section', async ({ page }) => {
  const problems = collectConsoleProblems(page);
  await signIn(page, 'advisor.demo', 'Demo!Advisor2026');
  await page.goto('/admin/mappings');
  await expect(page.getByRole('heading', { level: 1, name: /don.t have access/i })).toBeVisible();
  await expect(page.getByRole('button', { name: 'New mapping' })).toHaveCount(0);
  await expect(page.getByRole('link', { name: 'Position mapping', exact: true })).toHaveCount(0);
  expect(problems).toEqual([]);
});
