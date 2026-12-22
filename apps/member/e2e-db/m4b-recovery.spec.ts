import { expect, test } from '@playwright/test';

import { expectReflow, pressOn } from './support/checks';
import { collectConsoleProblems } from './support/console';
import { newActiveMember, signInByEmail } from './support/signupFlow';
import { codesFor, sinkMessages } from './support/sink';

/** M4b password recovery: the send hook mails the code in the member's language. */

const NEW_PASSWORD = 'Fresh!Pass2027';

test('@mobile a member recovers the password with the code, in their language', async ({
  page,
}, testInfo) => {
  test.setTimeout(90_000);
  // Desktop checks the Bulgarian mail, mobile the English one.
  const language = testInfo.project.name === 'mobile' ? 'en' : 'bg';
  const member = await newActiveMember('M4bRecover', language);
  const problems = collectConsoleProblems(page);
  const before = (await sinkMessages({ to: member.email }))[0]?.id ?? 0;

  await page.goto('/forgot-password');
  await page.getByLabel('Email address').fill(member.email);
  await page.getByLabel('Email address').press('Enter');
  await expect(page.getByText('We sent a 6-digit code to your email address.')).toBeVisible();
  const code = await codesFor(member.email, { after: before });
  const mail = (await sinkMessages({ to: member.email }))[0];
  expect(/[\u0400-\u04FF]/.test(mail?.text ?? '')).toBe(language === 'bg');
  await expectReflow(page);

  await page
    .getByRole('textbox', { name: /Reset code|digit/i })
    .first()
    .fill(code);
  await page.getByLabel('New password', { exact: true }).fill(NEW_PASSWORD);
  await page.getByLabel('Confirm new password').fill(NEW_PASSWORD);
  await pressOn(page.getByRole('button', { name: 'Reset password' }));
  await expect(page.getByText('Your password has been reset.')).toBeVisible();

  await signInByEmail(page, member.email, NEW_PASSWORD);
  await expect(
    page.getByRole('heading', { level: 1, name: /^Good (morning|afternoon|evening), / }),
  ).toBeVisible();
  expect(problems).toEqual([]);
});
