import { readFileSync } from 'node:fs';

import { expect, test, type Page } from '@playwright/test';

/**
 * Registry import (M2c.4): the system administrator downloads the fictional sample, uploads it,
 * reviews the counts and exceptions, applies, resolves and ignores exceptions, discards a second
 * upload, is refused a file with contact columns and reads the screen in Bulgarian. The mock
 * database lives in the tab's session storage, so it survives reloads within one test.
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

const FILE_LABEL = 'Registry export file (CSV)';

async function downloadSample(page: Page): Promise<{ name: string; buffer: Buffer }> {
  const [download] = await Promise.all([
    page.waitForEvent('download'),
    page.getByRole('button', { name: 'Download a fictional sample file' }).click(),
  ]);
  const path = await download.path();
  return { name: download.suggestedFilename(), buffer: readFileSync(path) };
}

async function uploadSample(page: Page, sample: { name: string; buffer: Buffer }) {
  await page
    .getByLabel(FILE_LABEL)
    .setInputFiles({ name: sample.name, mimeType: 'text/csv', buffer: sample.buffer });
  await page.getByRole('button', { name: 'Upload and check' }).click();
  await expect(page.getByRole('heading', { name: 'Review the import' })).toBeVisible();
}

test('the administrator imports the sample, resolves and ignores exceptions, and discards a second upload', async ({
  page,
}) => {
  const problems = collectConsoleProblems(page);
  await signIn(page, 'admin.demo', 'Demo!Admin2026');
  await page.goto('/admin/sync');
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
  await expect(
    page.getByText('The import never creates accounts or suspends anyone.'),
  ).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Import history' })).toBeVisible();

  const sample = await downloadSample(page);
  expect(sample.buffer.toString('utf8')).toContain('dem_id');
  await uploadSample(page, sample);
  const review = page
    .getByRole('heading', { name: 'Review the import' })
    .locator('xpath=ancestor::section[1]');
  await expect(review.getByText('Leaving the registry')).toBeVisible();
  await expect(review.getByText('Missing consent').first()).toBeVisible();

  // Apply by keyboard.
  await page.getByRole('button', { name: 'Apply', exact: true }).focus();
  await page.keyboard.press('Enter');
  const confirm = page.getByRole('alertdialog', { name: 'Apply this import?' });
  await expect(confirm).toBeVisible();
  await confirm.getByRole('button', { name: 'Apply', exact: true }).focus();
  await page.keyboard.press('Enter');
  await expect(page.getByRole('heading', { name: 'Role changes' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Position changes' })).toBeVisible();

  // Resolve one exception through the dialog; focus returns to the page.
  const resolve = page.getByRole('button', { name: 'Resolve REG-10659' });
  await resolve.focus();
  await page.keyboard.press('Enter');
  const dialog = page.getByRole('dialog', { name: 'Resolve exception' });
  await expect(dialog).toBeVisible();
  await dialog.getByRole('radio', { name: 'Keep the current data' }).click();
  await dialog.getByRole('textbox', { name: /Note/ }).fill('Keep what the chapter has.');
  await dialog.getByRole('button', { name: 'Resolve', exact: true }).click();
  await expect(dialog).toBeHidden();

  // Ignore another one.
  await page.getByRole('button', { name: 'Ignore REG-10544' }).click();
  const ignore = page.getByRole('dialog', { name: 'Ignore exception' });
  await ignore.getByRole('textbox', { name: /Note/ }).fill('Handled offline.');
  await ignore.getByRole('button', { name: 'Ignore', exact: true }).click();
  await expect(ignore).toBeHidden();

  // A second upload, then discard.
  await page.goto('/admin/sync');
  await uploadSample(page, sample);
  await page.getByRole('button', { name: 'Discard', exact: true }).click();
  const discard = page.getByRole('alertdialog', { name: 'Discard this import?' });
  await discard.getByRole('button', { name: 'Discard', exact: true }).click();
  await expect(page.getByLabel(FILE_LABEL)).toBeVisible();

  // A file with an e-mail column is refused before anything is sent.
  await page.getByLabel(FILE_LABEL).setInputFiles({
    name: 'with-email.csv',
    mimeType: 'text/csv',
    buffer: Buffer.from(
      'external_ref,dem_id,first_name,last_name,birth_date,chapter_code,email\nR1,D1,Ana,Ivanova,2000-01-01,CH-01,ana@example.org\n',
    ),
  });
  await expect(page.getByText(/contact data columns/)).toBeVisible();
  await expect(page.getByRole('button', { name: 'Upload and check' })).toBeDisabled();
  expect(problems).toEqual([]);
});

test('the registry import reads in Bulgarian without horizontal scroll', async ({ page }) => {
  const problems = collectConsoleProblems(page);
  await signIn(page, 'admin.demo', 'Demo!Admin2026');
  await page.goto('/more');
  await page
    .getByRole('radio', { name: /Български/ })
    .first()
    .click();
  await expect(page.locator('html')).toHaveAttribute('lang', 'bg');
  await page.goto('/admin/sync');
  await expect(page.getByRole('heading', { name: 'Импорт от регистъра' }).first()).toBeVisible();
  await expect(page.getByRole('heading', { name: 'История на импортите' })).toBeVisible();
  for (const width of [390, 320]) {
    await page.setViewportSize({ width, height: 800 });
    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    );
    expect(overflow).toBeLessThanOrEqual(0);
  }
  expect(problems).toEqual([]);
});
