import { expect, test, type Page } from '@playwright/test';

/**
 * M2d.5: the first sign-in wizard (`/welcome`). A person who has just claimed a seeded fictional link
 * is sent to the wizard: confirm the data, a photo (skipped), the enrichment questions, then the
 * questionnaire and home. Keyboard only through the first steps, a reload that resumes, and reflow
 * at 390 and 320 px.
 */

const TOKENS = {
  adult: 'c1a10000000000000000000000000001',
  noBirthDate: 'c1a10000000000000000000000000002',
} as const;
const PASSWORD = 'Test!Claim2026';
const ANSWER = 'I enjoy hiking, reading about history and helping to organise chapter events.';

function collectConsoleProblems(page: Page): string[] {
  const problems: string[] = [];
  page.on('console', (message) => {
    if (message.type() === 'error' || message.type() === 'warning')
      problems.push(`${message.type()}: ${message.text()}`);
  });
  page.on('pageerror', (error) => problems.push(`pageerror: ${error.message}`));
  return problems;
}

async function horizontalOverflow(page: Page): Promise<number> {
  return page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
}

/** Claims a seeded link through the public page; the account is active and signed in at the end. */
async function claim(page: Page, token: string, birthDate?: string) {
  await page.goto(`/invite/${token}`);
  if (birthDate) await page.getByLabel(/Date of birth/).fill(birthDate);
  await page.getByRole('button', { name: 'Continue' }).click();
  await page.getByLabel('Phone').fill('+359 888 000 444');
  await page.getByRole('textbox', { name: 'Password', exact: true }).fill(PASSWORD);
  await page.getByRole('textbox', { name: 'Confirm password' }).fill(PASSWORD);
  await page.getByRole('button', { name: 'Continue' }).click();
  await page.getByRole('checkbox', { name: /terms of use/ }).check();
  await page.getByRole('checkbox', { name: /privacy notice/ }).check();
  await page.getByRole('button', { name: 'Create account' }).click();
  const notice = page.getByText('Simulated codes').locator('..').locator('..');
  const codes = await notice.getByText(/^\d{6}$/).allTextContents();
  await page.getByLabel(/^Code sent to [a-z]/).fill(codes[0] ?? '');
  if (codes[1]) await page.getByLabel(/^Code sent to \+359/).fill(codes[1]);
  await page.getByRole('button', { name: 'Confirm' }).click();
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
}

const stepHeading = (page: Page, name: string) =>
  page.getByRole('heading', { level: 2, name, exact: true });

test('an adult is sent to the wizard, goes through every step and ends on the home page', async ({
  page,
}) => {
  const problems = collectConsoleProblems(page);
  await claim(page, TOKENS.adult);
  await page.goto('/');
  await expect(page).toHaveURL(/\/welcome/);
  await expect(stepHeading(page, 'Is your data correct?')).toBeVisible();
  await expect(page.getByText('Date of birth')).toBeVisible();
  expect(await horizontalOverflow(page)).toBeLessThanOrEqual(0);

  // Step 1 by keyboard: the heading takes focus on the next step.
  await page.getByRole('button', { name: 'Yes, this is correct' }).focus();
  await page.keyboard.press('Enter');
  await expect(stepHeading(page, 'Add a profile photo')).toBeFocused();
  expect(await horizontalOverflow(page)).toBeLessThanOrEqual(0);

  // A reload resumes at the saved step.
  await page.reload();
  await expect(stepHeading(page, 'Add a profile photo')).toBeVisible();

  await page.getByRole('button', { name: 'Skip for now' }).focus();
  await page.keyboard.press('Enter');
  await expect(stepHeading(page, 'Tell us about yourself')).toBeFocused();
  await expect(page.getByText('Only administrators see this.')).toBeVisible();

  // An answer that is too short is refused and focus goes to the field.
  const first = page.getByRole('textbox').first();
  await first.fill('too short');
  await page.getByRole('button', { name: 'Save and continue' }).click();
  await expect(first).toBeFocused();
  await first.fill(ANSWER);
  await page.getByRole('button', { name: 'Save and continue' }).click();

  // The existing questionnaire, then home.
  await expect(page).toHaveURL(/\/onboarding/);
  await page.getByRole('button', { name: /later/i }).click();
  await expect(page).not.toHaveURL(/\/(welcome|onboarding)/);
  await page.goto('/');
  await expect(page).not.toHaveURL(/\/welcome/);
  expect(problems.filter((p) => p.startsWith('pageerror'))).toEqual([]);
});

test('a person who gave the date of birth at the claim is not asked for it again', async ({
  page,
}) => {
  const problems = collectConsoleProblems(page);
  await claim(page, TOKENS.noBirthDate, '2001-05-17');
  await page.goto('/welcome');
  await expect(stepHeading(page, 'Is your data correct?')).toBeVisible();
  await page.getByRole('button', { name: 'Something is wrong' }).click();
  await page.getByRole('button', { name: 'Send the note and continue' }).click();
  await expect(page.getByRole('textbox', { name: /What should be corrected/ })).toBeFocused();
  await page
    .getByRole('textbox', { name: /What should be corrected/ })
    .fill('My middle name is missing');
  await page.getByRole('button', { name: 'Send the note and continue' }).click();
  await expect(stepHeading(page, 'Add a profile photo')).toBeVisible();
  await expect(page.getByLabel(/Date of birth/)).toHaveCount(0);
  expect(problems.filter((p) => p.startsWith('pageerror'))).toEqual([]);
});

for (const width of [390, 320]) {
  test(`the wizard reflows at ${width} px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 800 });
    await claim(page, TOKENS.adult);
    await page.goto('/welcome');
    await expect(stepHeading(page, 'Is your data correct?')).toBeVisible();
    expect(await horizontalOverflow(page)).toBeLessThanOrEqual(0);
    await page.getByRole('button', { name: 'Something is wrong' }).click();
    expect(await horizontalOverflow(page)).toBeLessThanOrEqual(0);
    await page.getByRole('button', { name: 'Cancel' }).click();
    await page.getByRole('button', { name: 'Yes, this is correct' }).click();
    await expect(stepHeading(page, 'Add a profile photo')).toBeVisible();
    expect(await horizontalOverflow(page)).toBeLessThanOrEqual(0);
    await page.getByRole('button', { name: 'Skip for now' }).click();
    await expect(stepHeading(page, 'Tell us about yourself')).toBeVisible();
    await page.getByRole('button', { name: 'Add an account' }).click();
    expect(await horizontalOverflow(page)).toBeLessThanOrEqual(0);
    // Touch targets are 44 px on a touch device (the mobile project).
    if (test.info().project.name === 'mobile') {
      for (const button of await page.getByRole('main').getByRole('button').all()) {
        const box = await button.boundingBox();
        if (box) expect(box.height, await button.innerText()).toBeGreaterThanOrEqual(44);
      }
    }
  });
}
