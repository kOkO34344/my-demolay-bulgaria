import { readFileSync } from 'node:fs';
import path from 'node:path';

import { expect, test, type Browser } from '@playwright/test';

import { stackEnv } from '../src/test/stack/env';
import { expectReflow, openByKeyboard, pressOn } from './support/checks';
import { collectConsoleProblems } from './support/console';
import { uniqueName } from './support/data';
import { signInAs } from './support/signupFlow';
import { resetFunctionLimits } from './support/sink';

/**
 * M4b rituals: the administrator uploads one, a member and a parent download it through
 * `resource-download`, cross-origin and under the preview's production CSP.
 */

const DOC = path.resolve(import.meta.dirname, 'fixtures/doc.pdf');

async function downloadAs(browser: Browser, key: string, title: string) {
  const context = await browser.newContext();
  const page = await context.newPage();
  const problems = collectConsoleProblems(page);
  await signInAs(page, key);
  const response = await page.goto(`/resources?q=${encodeURIComponent(title)}`);
  const csp = response?.headers()['content-security-policy'] ?? (await page.content());
  expect(csp).toContain(new URL(stackEnv().SUPABASE_URL).origin);
  await expect(page.getByText(/Every ritual you download carries your name/)).toBeVisible();
  await expectReflow(page);

  resetFunctionLimits();
  const answered = page.waitForResponse(
    (r) => r.url().includes('/functions/v1/resource-download') && r.request().method() === 'POST',
  );
  const [download] = await Promise.all([
    page.waitForEvent('download'),
    pressOn(page.getByRole('button', { name: /^Download / })),
  ]);
  const answer = await answered;
  expect(answer.status()).toBe(200);
  expect(new URL(answer.url()).origin).not.toBe(new URL(page.url()).origin);
  expect(download.suggestedFilename()).toBe('doc.pdf');
  const file = await download.path();
  expect(readFileSync(file).subarray(0, 5).toString()).toBe('%PDF-');
  // The copy with the name on it, not the upload.
  expect(readFileSync(file).length).toBeGreaterThan(readFileSync(DOC).length);
  await expect(page.getByText(/Download started\. The file is watermarked for .+\./)).toBeVisible();
  expect(problems).toEqual([]);
  await context.close();
}

test('@mobile an uploaded ritual downloads with a watermark for a member and a parent', async ({
  page,
  browser,
}) => {
  test.setTimeout(120_000);
  const problems = collectConsoleProblems(page);
  const title = uniqueName('M4b ritual');

  await signInAs(page, 'u-admin');
  await page.goto('/resources');
  const dialog = page.getByRole('dialog', { name: 'New resource' });
  await openByKeyboard(page.getByRole('button', { name: 'New resource' }), dialog);
  await dialog.getByRole('group', { name: 'English' }).getByLabel('Title').fill(title);
  await dialog
    .getByRole('group', { name: 'English' })
    .getByLabel('Description')
    .fill('A ritual for the test.');
  await pressOn(dialog.getByRole('combobox', { name: /^Category/ }));
  await page.getByRole('option', { name: 'Rituals' }).press('Enter');
  await dialog.getByLabel('File', { exact: true }).setInputFiles(DOC);
  await expect(dialog.getByText('Selected file: doc.pdf')).toBeVisible();
  await expectReflow(page);
  await pressOn(dialog.getByRole('button', { name: 'Add resource' }));
  await expect(page.getByText('Resource added.')).toBeVisible();
  expect(problems).toEqual([]);

  await downloadAs(browser, 'u-member', title);
  await downloadAs(browser, 'u-parent', title);
});
