import { expect, test } from '@playwright/test';

import {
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
 * M2f.8 numbered receipt: a Treasurer records a transfer, the member opens the receipt from the payment history, sees
 * both languages and the number, and the print layout shows the receipt without the navigation. No console errors.
 */

test('the member opens and prints the receipt of a recorded transfer', async ({ page }) => {
  await page.clock.setFixedTime(JANUARY_2027);
  const problems = collectConsoleProblems(page);
  await signIn(page, TREASURER);
  const toast = await recordTransfer(page, 'DM-DEM-BG-10421-2027-01', '8,00');
  const number = /DM-R-2027-\d{6}/.exec(toast)?.[0] as string;
  await signOut(page);

  await signIn(page, MEMBER);
  await page.goto('/dues');
  await page.getByRole('link', { name: `Receipt ${number}` }).click();
  await expect(page).toHaveURL(/\/dues\/receipt\//);
  const receipt = page.getByRole('article', { name: number });
  await expect(receipt.getByRole('heading', { name: 'Разписка за плащане' })).toBeVisible();
  await expect(receipt.getByRole('heading', { name: 'Payment receipt' })).toBeVisible();
  await expect(receipt.getByText('ЕИК 207264054', { exact: false }).first()).toBeVisible();
  await expect(receipt.getByText('It is not a VAT invoice.', { exact: false })).toBeVisible();
  await noHorizontalScroll(page, [360, 320]);

  await page.emulateMedia({ media: 'print' });
  await expect(receipt).toBeVisible();
  await expect(page.getByRole('button', { name: 'Print or save as PDF' })).toBeHidden();
  const navigation = page.getByRole('navigation').first();
  await expect(navigation).toBeHidden();
  // the print rule stays loaded after an in-app move but touches no other page
  await page.emulateMedia({ media: 'screen' });
  await page.getByRole('link', { name: 'Back to dues' }).click();
  await expect(page).toHaveURL(/\/dues$/);
  await page.emulateMedia({ media: 'print' });
  await expect(page.getByRole('main').getByText('You are paid up')).toBeVisible();
  await expect(page.getByRole('navigation').first()).toBeVisible();
  await page.emulateMedia({ media: 'screen' });
  expect(problems).toEqual([]);
});
