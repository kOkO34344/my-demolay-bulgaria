import { expect, test } from '@playwright/test';

import {
  ADMIN,
  CHAIRMAN,
  collectConsoleProblems,
  JANUARY_2027,
  MEMBER,
  noHorizontalScroll,
  recordTransfer,
  signIn,
  signOut,
  TREASURER,
} from './duesHelpers';

/**
 * M2f.4 treasury on the mock backend, in January 2027: a chapter Treasurer records a transfer from a pasted reference
 * and the payer's balance drops; a national reader exports the balances; a Chairman sees no Record button. No console
 * errors; desktop and 390 px projects.
 */

test.beforeEach(async ({ page }) => {
  await page.clock.setFixedTime(JANUARY_2027);
});

test('a Treasurer records a transfer and the payer is paid up', async ({ page }) => {
  const problems = collectConsoleProblems(page);
  await signIn(page, TREASURER);
  await page.goto('/treasury');
  await expect(page.getByRole('region', { name: 'Figures' })).toBeVisible();
  await noHorizontalScroll(page);
  await recordTransfer(page, 'DM-DEM-BG-10421-2027-01', '8,00');
  await signOut(page);

  await signIn(page, MEMBER);
  await page.goto('/dues');
  await expect(page.getByRole('main').getByText('You are paid up')).toBeVisible();
  expect(problems).toEqual([]);
});

test('the sysadmin exports the balances', async ({ page }) => {
  const problems = collectConsoleProblems(page);
  await signIn(page, ADMIN);
  await page.goto('/treasury?tab=members');
  await expect(page.getByRole('table', { name: 'Members and their dues' })).toBeVisible();
  await page.getByRole('button', { name: 'Balances (CSV)' }).click();
  const confirm = page.getByRole('alertdialog', { name: 'Export balances?' });
  await expect(confirm.getByText(/holds names and amounts/)).toBeVisible();
  const download = page.waitForEvent('download');
  await confirm.getByRole('button', { name: 'Export' }).click();
  expect((await download).suggestedFilename()).toMatch(/^dues-balances-2027-01-10\.csv$/);
  await noHorizontalScroll(page);
  expect(problems).toEqual([]);
});

test('a Chairman reads the chapter and records nothing', async ({ page }) => {
  const problems = collectConsoleProblems(page);
  await signIn(page, CHAIRMAN);
  await page.goto('/treasury?tab=payments');
  await expect(page.getByText('You can see payments but not record them.')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Record payment' })).toHaveCount(0);
  expect(problems).toEqual([]);
});
