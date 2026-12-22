import { expect, test } from '@playwright/test';

import { expectReflow, openByKeyboard, pressOn } from './support/checks';
import { collectConsoleProblems } from './support/console';
import {
  fullName,
  newApplicant,
  signInAs,
  signInByEmail,
  signUpToCodes,
  signupCodes,
  typeCodes,
} from './support/signupFlow';
import { sinkMessages } from './support/sink';

/**
 * M4b signup with the real function, hooks and GoTrue: a visitor signs up with the codes of the
 * mail and the SMS, waits, the national officer approves by keyboard, the new member signs in.
 */

test('@mobile a visitor signs up with the sent codes, is approved and signs in', async ({
  page,
  browser,
}) => {
  test.setTimeout(120_000);
  const problems = collectConsoleProblems(page);
  const a = newApplicant('M4bSignup');

  await page.goto('/signup');
  await signUpToCodes(page, a, { invited: false });
  await expectReflow(page);
  expect((await sinkMessages({ to: a.phone }))[0]?.channel).toBe('sms');
  await typeCodes(page, await signupCodes(a));
  await pressOn(page.getByRole('button', { name: 'Confirm' }));
  await expect(page.getByText('Your account is waiting for verification')).toBeVisible();

  const officer = await browser.newContext();
  const queue = await officer.newPage();
  const queueProblems = collectConsoleProblems(queue);
  await signInAs(queue, 'u-national-officer');
  await queue.goto('/verification');
  const drawer = queue.getByRole('dialog', { name: fullName(a) });
  await openByKeyboard(queue.getByRole('button', { name: `Review ${fullName(a)}` }), drawer);
  await pressOn(drawer.getByRole('button', { name: 'Approve' }));
  await pressOn(queue.getByRole('alertdialog').getByRole('button', { name: 'Approve' }));
  await expect(queue.getByText(`${fullName(a)} approved.`)).toBeVisible();
  expect(queueProblems).toEqual([]);
  await officer.close();

  await signInByEmail(page, a.email);
  await expect(
    page.getByRole('heading', { level: 1, name: `Welcome, ${a.firstName}` }),
  ).toBeVisible();
  expect(problems).toEqual([]);
});
