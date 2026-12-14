import { expect, test, type Locator, type Page } from '@playwright/test';

/**
 * Roles and special permissions: the system administrator assigns and ends a manual role by
 * keyboard, grants, revokes and sees a special permission take effect for the member; the advisor
 * sees the Roles tab read only; the Secretary is denied. Every test starts from the seeded store.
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

const ADMIN = ['admin.demo', 'Demo!Admin2026'] as const;
const MEMBER = ['member.demo', 'Demo!Member2026'] as const;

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

/** A focused field in a dialog stays clear of the action bar. */
async function clearOfActionBar(dialog: Locator, field: Locator, action: string) {
  await field.focus();
  const box = await field.boundingBox();
  const bar = await dialog.getByRole('button', { name: action, exact: true }).boundingBox();
  expect(box && bar && box.y + box.height <= bar.y).toBe(true);
}

/** Types a name into a member picker and chooses the match with the keyboard. */
async function pickByKeyboard(dialog: Locator, page: Page, label: string, name: string) {
  const search = dialog.getByLabel(label, { exact: true });
  await search.focus();
  await page.keyboard.type(name);
  const result = dialog
    .getByRole('list', { name: `${label}: matching members` })
    .getByRole('button', { name: new RegExp(name) });
  await expect(result).toBeVisible();
  await result.focus();
  await page.keyboard.press('Enter');
  await expect(dialog.getByRole('button', { name: /^Change the member/ }).first()).toBeVisible();
}

async function chooseOption(page: Page, dialog: Locator, field: RegExp, option: string) {
  await dialog.getByRole('combobox', { name: field }).click();
  await page.getByRole('option', { name: option }).click();
}

test('the administrator assigns a manual role by keyboard and ends it with a reason', async ({
  page,
}) => {
  const problems = collectConsoleProblems(page);
  await signIn(page, ...ADMIN);
  await page.goto('/admin');
  await page.getByRole('link', { name: 'Roles', exact: true }).first().click();
  await expect(page).toHaveURL(/\/admin\/roles/);
  await expect(page.getByRole('heading', { level: 2, name: 'Roles' })).toBeVisible();
  await expect(page.getByRole('table').first()).toContainText('Chapter Secretary');
  await noHorizontalScroll(page);

  const assign = page.getByRole('button', { name: 'Assign role' });
  await assign.focus();
  await page.keyboard.press('Enter');
  const dialog = page.getByRole('dialog', { name: 'Assign a role' });
  await expect(dialog).toBeVisible();
  // Escape returns focus to the button that opened the dialog.
  await page.keyboard.press('Escape');
  await expect(dialog).toBeHidden();
  await expect(assign).toBeFocused();

  await page.keyboard.press('Enter');
  await expect(dialog).toBeVisible();
  await pickByKeyboard(dialog, page, 'Member', 'Teodor Kirilov');
  await chooseOption(page, dialog, /^Role/, 'Chapter Treasurer');
  await expect(dialog.getByRole('combobox', { name: /^Scope/ })).toContainText('Chapter');
  await chooseOption(page, dialog, /^Chapter/, 'Sveta Sofia Chapter');
  const reason = dialog.getByLabel(/^Reason/);
  await reason.fill('Covers the Treasurer for the autumn term.');
  await clearOfActionBar(dialog, reason, 'Assign role');
  await dialog.getByRole('button', { name: 'Assign role', exact: true }).click();
  await expect(page.getByText('Role assigned')).toBeVisible();
  await expect(dialog).toBeHidden();

  const row = page.getByRole('row').filter({ hasText: 'Teodor Kirilov' });
  await expect(row).toContainText('Chapter Treasurer');
  await expect(row).toContainText('Assigned manually');

  await row.getByRole('button', { name: /^End the role/ }).click();
  const end = page.getByRole('dialog', { name: 'End this role' });
  await end.getByLabel(/^Reason/).fill('The term has ended.');
  await end.getByRole('button', { name: 'End role', exact: true }).click();
  await expect(page.getByText('Role ended')).toBeVisible();
  await expect(page.getByRole('row').filter({ hasText: 'Teodor Kirilov' })).toHaveCount(0);

  await page.getByRole('checkbox', { name: 'Show ended roles' }).click();
  await expect(page.getByRole('row').filter({ hasText: 'Teodor Kirilov' })).toContainText(
    'The term has ended.',
  );
  await noHorizontalScroll(page);
  expect(problems).toEqual([]);
});

test('the administrator grants a special permission, refuses 181 days and revokes it', async ({
  page,
}) => {
  const problems = collectConsoleProblems(page);
  await signIn(page, ...ADMIN);
  await page.goto('/admin/roles?tab=special');
  const table = page.getByRole('table').first();
  await expect(table).toContainText('Upload resources');
  await expect(table).toContainText('Scheduled');

  await page.getByRole('button', { name: 'Grant special permission' }).click();
  const dialog = page.getByRole('dialog', { name: 'Grant a special permission' });
  await pickByKeyboard(dialog, page, 'Member', 'Plamen Todorov');
  await chooseOption(page, dialog, /^Permission/, 'Create events');
  await expect(dialog.getByRole('combobox', { name: /^Scope/ })).toContainText('Chapter');
  await chooseOption(page, dialog, /^Chapter/, 'Sveta Sofia Chapter');
  await pickByKeyboard(dialog, page, 'Approver', 'Emil Kostov');
  await dialog.getByLabel(/^Reason/).fill('Organising the charity run.');

  // 181 days is refused in the form.
  const startDate = await dialog.getByLabel('Start date').inputValue();
  const tooLate = new Date(`${startDate}T12:00:00Z`);
  tooLate.setUTCDate(tooLate.getUTCDate() + 181);
  await dialog.getByLabel('End date').fill(tooLate.toISOString().slice(0, 10));
  await dialog.getByRole('button', { name: 'Grant permission', exact: true }).click();
  await expect(dialog.getByText('The permission may last at most 180 days.')).toBeVisible();

  await dialog.getByRole('button', { name: '30 days' }).click();
  await clearOfActionBar(dialog, dialog.getByLabel(/^Reason/), 'Grant permission');
  await dialog.getByRole('button', { name: 'Grant permission', exact: true }).click();
  await expect(page.getByText('Special permission granted')).toBeVisible();
  const row = page.getByRole('row').filter({ hasText: 'Organising the charity run.' });
  await expect(row).toContainText('Create events');
  await expect(row).toContainText('Active');
  await expect(page.getByText(/approver/i)).toHaveCount(0);

  await row.getByRole('button', { name: /^Revoke/ }).click();
  const revoke = page.getByRole('dialog', { name: 'Revoke this permission' });
  await revoke.getByLabel(/^Reason/).fill('The run was cancelled.');
  await revoke.getByRole('button', { name: 'Revoke permission', exact: true }).click();
  await expect(page.getByText('Special permission revoked')).toBeVisible();
  await expect(
    page.getByRole('row').filter({ hasText: 'Organising the charity run.' }),
  ).toHaveCount(0);
  await page.getByRole('checkbox', { name: 'Show expired and revoked' }).click();
  await expect(
    page.getByRole('row').filter({ hasText: 'Organising the charity run.' }),
  ).toContainText('Revoked');
  await noHorizontalScroll(page);
  expect(problems).toEqual([]);
});

test('a special permission takes effect for the member and ends when it is revoked', async ({
  page,
}) => {
  const problems = collectConsoleProblems(page);
  await signIn(page, ...MEMBER);
  await page.goto('/events');
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
  await expect(page.getByRole('link', { name: 'New event' })).toHaveCount(0);
  await signOut(page);

  await signIn(page, ...ADMIN);
  await page.goto('/admin/roles?tab=special');
  await page.getByRole('button', { name: 'Grant special permission' }).click();
  const dialog = page.getByRole('dialog', { name: 'Grant a special permission' });
  await pickByKeyboard(dialog, page, 'Member', 'Martin Georgiev');
  await chooseOption(page, dialog, /^Permission/, 'Create events');
  await chooseOption(page, dialog, /^Chapter/, 'Sveta Sofia Chapter');
  await pickByKeyboard(dialog, page, 'Approver', 'Emil Kostov');
  await dialog.getByLabel(/^Reason/).fill('Helps to organise the spring hike.');
  await dialog.getByRole('button', { name: 'Grant permission', exact: true }).click();
  await expect(page.getByText('Special permission granted')).toBeVisible();
  await signOut(page);

  await signIn(page, ...MEMBER);
  await page.goto('/events');
  await expect(page.getByRole('link', { name: 'New event' })).toBeVisible();
  await page.goto('/events/new');
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
  await expect(page.getByRole('heading', { level: 1, name: /don.t have access/i })).toHaveCount(0);
  await signOut(page);

  await signIn(page, ...ADMIN);
  await page.goto('/admin/roles?tab=special');
  const row = page.getByRole('row').filter({ hasText: 'Martin Georgiev' });
  await row.getByRole('button', { name: /^Revoke/ }).click();
  const revoke = page.getByRole('dialog', { name: 'Revoke this permission' });
  await revoke.getByLabel(/^Reason/).fill('The hike is organised.');
  await revoke.getByRole('button', { name: 'Revoke permission', exact: true }).click();
  await expect(page.getByText('Special permission revoked')).toBeVisible();
  await signOut(page);

  await signIn(page, ...MEMBER);
  await page.goto('/events');
  await expect(page.getByRole('link', { name: 'New event' })).toHaveCount(0);
  await page.goto('/events/new');
  await expect(page.getByRole('heading', { level: 1, name: /don.t have access/i })).toBeVisible();
  expect(problems).toEqual([]);
});

test('the screen shows in Bulgarian', async ({ page }) => {
  const problems = collectConsoleProblems(page);
  await signIn(page, ...ADMIN);
  await page.goto('/more');
  await page.getByRole('radio', { name: /Български/ }).click();
  await page.goto('/admin/roles');
  await expect(page.getByRole('heading', { level: 2, name: 'Роли' })).toBeVisible();
  await page.getByRole('button', { name: 'Задай роля' }).click();
  const dialog = page.getByRole('dialog', { name: 'Задаване на роля' });
  await expect(dialog.getByLabel('Член', { exact: true })).toBeVisible();
  await expect(dialog.getByText(/не назовавайте непълнолетни/)).toBeVisible();
  await noHorizontalScroll(page);
  expect(problems).toEqual([]);
});

test('the advisor sees only ch-1 rows and no actions; the Secretary is denied', async ({
  page,
}) => {
  const problems = collectConsoleProblems(page);
  await signIn(page, 'advisor.demo', 'Demo!Advisor2026');
  await page.goto('/admin/roles?dialog=assign');
  await expect(page.getByRole('heading', { level: 2, name: 'Roles' })).toBeVisible();
  const table = page.getByRole('table').first();
  await expect(table).toContainText('Chapter Secretary');
  await expect(table).not.toContainText('Plovdiv');
  await expect(page.getByText(/You can see role holders in your scope/)).toBeVisible();
  await expect(page.getByRole('button', { name: 'Assign role' })).toHaveCount(0);
  await expect(page.getByRole('button', { name: /^End the role/ })).toHaveCount(0);
  await expect(page.getByRole('columnheader', { name: 'Reason' })).toHaveCount(0);
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await page.goto('/admin/roles?tab=special');
  await expect(page.getByRole('button', { name: 'Grant special permission' })).toHaveCount(0);
  await noHorizontalScroll(page);
  await signOut(page);

  await signIn(page, 'officer.demo', 'Demo!Officer2026');
  await page.goto('/admin/roles');
  await expect(page.getByRole('heading', { level: 1, name: /don.t have access/i })).toBeVisible();
  expect(problems).toEqual([]);
});
