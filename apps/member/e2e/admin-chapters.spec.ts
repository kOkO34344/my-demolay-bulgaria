import { expect, test, type Page } from '@playwright/test';

/**
 * Chapters administration: the system administrator creates a chapter by keyboard, edits a meeting
 * schedule, deactivates and reactivates a chapter, meets the duplicate-slug error and the Bulgarian
 * labels; the National Coordinator is denied. The mock database lives in the tab's session storage.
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

async function fillRequired(page: Page, slug: string) {
  const dialog = page.getByRole('dialog');
  await dialog.getByLabel(/^Web address/).fill(slug);
  const en = dialog.getByRole('group', { name: 'English' });
  const bg = dialog.getByRole('group', { name: 'Bulgarian' });
  await en.getByLabel(/^Name/).fill('Test Chapter');
  await en.getByLabel(/^City/).fill('Plovdiv');
  await en.getByLabel(/^Meeting schedule/).fill('Every Friday, 19:00');
  await en.getByLabel(/^Venue/).fill('The lodge hall');
  await bg.getByLabel(/^Name/).fill('Тестова обител');
  await bg.getByLabel(/^City/).fill('Пловдив');
  await bg.getByLabel(/^Meeting schedule/).fill('Всеки петък, 19:00 ч.');
  await bg.getByLabel(/^Venue/).fill('Залата на ложата');
}

test('the administrator opens Chapters, creates a chapter by keyboard and edits a schedule', async ({
  page,
}) => {
  const problems = collectConsoleProblems(page);
  await signIn(page, 'admin.demo', 'Demo!Admin2026');
  await page.goto('/admin/chapters');

  await expect(page.getByRole('heading', { level: 2, name: 'Chapters' })).toBeVisible();
  await expect(page.getByRole('link', { name: 'Chapters', exact: true })).toBeVisible();
  await expect(page.getByRole('status').filter({ hasText: '5 chapters' })).toBeAttached();
  await noHorizontalScroll(page);

  // Escape returns focus to the button that opened the form.
  const newChapter = page.getByRole('button', { name: 'New chapter' });
  await newChapter.focus();
  await page.keyboard.press('Enter');
  const dialog = page.getByRole('dialog', { name: 'New chapter' });
  await expect(dialog).toBeVisible();
  await expect(page).toHaveURL(/edit=new/);
  await page.keyboard.press('Tab');
  await expect(dialog.locator(':focus')).toHaveCount(1);
  await page.keyboard.press('Escape');
  await expect(dialog).toBeHidden();
  await expect(newChapter).toBeFocused();

  await newChapter.click();
  await fillRequired(page, 'test-chapter');
  await dialog.getByRole('button', { name: 'Create chapter' }).click();
  await expect(page.getByText('Chapter created.')).toBeVisible();
  await expect(dialog).toBeHidden();
  await expect(page.getByRole('status').filter({ hasText: '6 chapters' })).toBeAttached();
  await expect(page.getByText('Test Chapter', { exact: true })).toBeVisible();

  // Edit a meeting schedule, then see it in the form again.
  await page.getByRole('button', { name: 'Edit Sveti Arhangel Mihail Chapter' }).click();
  const edit = page.getByRole('dialog', { name: 'Edit chapter' });
  const schedule = edit.getByRole('group', { name: 'English' }).getByLabel(/^Meeting schedule/);
  await expect(schedule).toBeVisible();
  await schedule.fill('Every first Saturday, 11:00');
  await edit.getByRole('button', { name: 'Save changes' }).click();
  await expect(page.getByText('Chapter saved.')).toBeVisible();
  await expect(edit).toBeHidden();
  const editButton = page.getByRole('button', { name: 'Edit Sveti Arhangel Mihail Chapter' });
  await editButton.focus();
  await page.keyboard.press('Enter');
  await expect(
    page
      .getByRole('dialog', { name: 'Edit chapter' })
      .getByRole('group', { name: 'English' })
      .getByLabel(/^Meeting schedule/),
  ).toHaveValue('Every first Saturday, 11:00');
  // The loaded form replaces a loading dialog and still returns focus to the Edit button.
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog', { name: 'Edit chapter' })).toBeHidden();
  await expect(editButton).toBeFocused();
  await noHorizontalScroll(page);
  expect(problems).toEqual([]);
});

test('the administrator deactivates and reactivates a chapter', async ({ page }) => {
  const problems = collectConsoleProblems(page);
  await signIn(page, 'admin.demo', 'Demo!Admin2026');
  await page.goto('/admin/chapters');
  const name = 'Tsarevgrad Tarnov Chapter';

  await page.getByRole('button', { name: `Deactivate ${name}` }).click();
  const confirm = page.getByRole('alertdialog');
  await expect(confirm).toContainText('The members stay in the chapter');
  await confirm.getByRole('button', { name: 'Deactivate chapter' }).click();
  await expect(page.getByText('Chapter deactivated.')).toBeVisible();
  await expect(page.getByRole('button', { name: `Activate ${name}` })).toBeVisible();

  await page.getByRole('radio', { name: 'Inactive' }).click();
  await expect(page).toHaveURL(/status=inactive/);
  await expect(page.getByRole('status').filter({ hasText: '1 chapter' })).toBeAttached();

  await page.getByRole('button', { name: `Activate ${name}` }).click();
  await page.getByRole('alertdialog').getByRole('button', { name: 'Activate chapter' }).click();
  await expect(page.getByText('Chapter activated.')).toBeVisible();
  expect(problems).toEqual([]);
});

test('a taken slug is reported on the slug field and the form shows in Bulgarian', async ({
  page,
}) => {
  const problems = collectConsoleProblems(page);
  await signIn(page, 'admin.demo', 'Demo!Admin2026');
  await page.goto('/admin/chapters?edit=new');
  const dialog = page.getByRole('dialog', { name: 'New chapter' });
  await expect(dialog).toBeVisible();
  await fillRequired(page, 'sveta-sofia');
  await dialog.getByRole('button', { name: 'Create chapter' }).click();
  const slug = dialog.getByLabel(/^Web address/);
  await expect(slug).toHaveAttribute('aria-invalid', 'true');
  await expect(dialog).toContainText('This address is already used by another chapter.');
  await expect(slug).toBeFocused();

  // The long form keeps the focused field clear of the action bar.
  const founded = dialog.getByLabel(/^Founded on/);
  await founded.focus();
  const field = await founded.boundingBox();
  const bar = await dialog.getByRole('button', { name: 'Create chapter' }).boundingBox();
  expect(field && bar && field.y + field.height <= bar.y).toBe(true);

  await page.goto('/more');
  await page.getByRole('radio', { name: /Български/ }).click();
  await page.goto('/admin/chapters');
  await expect(page.getByRole('heading', { level: 2, name: 'Обители' })).toBeVisible();
  await expect(page.getByText('Обител „Света София“')).toBeVisible();
  await page.getByRole('button', { name: 'Нова обител' }).click();
  const bgDialog = page.getByRole('dialog', { name: 'Нова обител' });
  await expect(bgDialog.getByLabel(/^Уеб адрес/)).toBeVisible();
  await expect(bgDialog.getByRole('group', { name: 'Български' })).toBeVisible();
  await noHorizontalScroll(page);
  expect(problems).toEqual([]);
});

test('the National Coordinator is denied the Chapters section', async ({ page }) => {
  const problems = collectConsoleProblems(page);
  await signIn(page, 'national.officer.demo', 'Demo!National2026');
  await page.goto('/admin/chapters');
  await expect(page.getByRole('heading', { level: 1, name: /don.t have access/i })).toBeVisible();
  await expect(page.getByRole('button', { name: 'New chapter' })).toHaveCount(0);
  expect(problems).toEqual([]);
});
