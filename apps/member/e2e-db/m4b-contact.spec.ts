import { expect, test } from '@playwright/test';

import { expectReflow, pressOn } from './support/checks';
import { collectConsoleProblems } from './support/console';
import { newActiveMember, signInByEmail } from './support/signupFlow';
import { codesFor, nextSmsPhone, sinkMessages } from './support/sink';

/**
 * M4b phone change through the UI, with a number that has no test code: the SMS comes from the send
 * hook. The email change has no screen (hooks.integration.test.ts and the staging gate cover it).
 */

test('@mobile a member changes the phone number with the code of the SMS', async ({
  page,
}, testInfo) => {
  test.setTimeout(90_000);
  const language = testInfo.project.name === 'mobile' ? 'en' : 'bg';
  const member = await newActiveMember('M4bPhone', language);
  const phone = nextSmsPhone();
  const problems = collectConsoleProblems(page);
  await signInByEmail(page, member.email);
  await expect(
    page.getByRole('heading', { level: 1, name: /^Good (morning|afternoon|evening), / }),
  ).toBeVisible();

  await page.goto('/profile#phone');
  const card = page.locator('#phone');
  await card.getByLabel('New phone number').fill(phone);
  await pressOn(card.getByRole('button', { name: 'Send a code' }));
  await expect(card.getByText(`New number: ${phone}`)).toBeVisible();
  const code = await codesFor(phone);
  const sms = (await sinkMessages({ to: phone }))[0];
  expect(sms?.channel).toBe('sms');
  expect(/[\u0400-\u04FF]/.test(sms?.text ?? '')).toBe(language === 'bg');
  await expectReflow(page);

  await card.getByLabel('Confirmation code').fill(code);
  await pressOn(card.getByRole('button', { name: 'Confirm number' }));
  await expect(page.getByText('Your phone number was changed and verified.')).toBeVisible();
  await page.reload();
  await expect(page.locator('#phone').getByText(phone, { exact: true })).toBeVisible();
  expect(problems).toEqual([]);
});
