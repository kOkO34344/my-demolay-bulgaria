import { expect, test } from '@playwright/test';

import {
  COORDINATOR,
  collectConsoleProblems,
  DENIED,
  JANUARY_2027,
  MEMBER,
  noHorizontalScroll,
  PARENT,
  signIn,
} from './duesHelpers';

/**
 * M2f.3 payer pages on the mock backend, with the clock in January 2027: a member sees the January charge, changes the
 * plan and copies the reference; a parent sees the child's dues; the old-debts page; an advisor owes nothing; a member
 * cannot open the treasury. No console errors; desktop and 390 px projects.
 */

const REFERENCE = 'DM-DEM-BG-10421-2027-01';

test.beforeEach(async ({ page }) => {
  await page.clock.setFixedTime(JANUARY_2027);
});

test('a member sees the charge, changes the plan and copies the reference', async ({
  page,
  context,
}) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  const problems = collectConsoleProblems(page);
  await signIn(page, MEMBER);
  await page.goto('/dues');
  const main = page.getByRole('main');
  await expect(main.getByText('You have dues to pay')).toBeVisible();
  await expect(main.getByText(REFERENCE)).toBeVisible();
  await expect(main.getByRole('button', { name: 'Pay €8.00 by card' })).toBeDisabled();
  await expect(
    main.getByText('Card payment is not available yet. Pay by bank transfer below.'),
  ).toBeVisible();

  await main.getByLabel('Quarterly: €24.00').check();
  await main.getByRole('button', { name: 'Save plan' }).click();
  await expect(page.getByText(/^Plan saved: Quarterly from/)).toBeVisible();

  await main.getByRole('button', { name: 'Copy reference' }).click();
  await expect(main.getByText('Payment reference copied.')).toBeVisible();
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(REFERENCE);

  await noHorizontalScroll(page);
  expect(problems).toEqual([]);
});

test('a parent sees the dues of the child', async ({ page }) => {
  const problems = collectConsoleProblems(page);
  await signIn(page, PARENT);
  await page.goto('/dues');
  const main = page.getByRole('main');
  await expect(main.getByText('There are dues to pay')).toBeVisible();
  await expect(main.getByText(/^What .+ owes, the plan and how to pay\.$/)).toBeVisible();
  await expect(main.getByText(REFERENCE)).toBeVisible();
  // a person who is not the parent's child is not found
  await page.goto('/dues?person=u-officer');
  await expect(page.getByText('Page not found')).toBeVisible();
  expect(problems).toEqual([]);
});

test('the old-debts page and the people who owe nothing', async ({ page }) => {
  const problems = collectConsoleProblems(page);
  await signIn(page, MEMBER);
  await page.goto('/dues/old');
  await expect(
    page.getByRole('heading', { level: 1, name: 'Old debts (2022–2026)' }),
  ).toBeVisible();
  await expect(page.getByText('You have no old debts.')).toBeVisible();
  await page.goto('/treasury');
  await expect(page.getByText(DENIED)).toBeVisible();
  await page.goto('/more');
  await page.getByRole('main').getByRole('button', { name: 'Sign out' }).click();
  await expect(page).toHaveURL(/\/login$/);

  await signIn(page, COORDINATOR);
  await page.goto('/dues');
  await expect(page.getByText('Advisors pay through eScribe, not in the app.')).toBeVisible();
  await noHorizontalScroll(page);
  expect(problems).toEqual([]);
});
