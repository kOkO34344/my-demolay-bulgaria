import { expect, test, type Page } from '@playwright/test';

/**
 * M2d.4: the claim at the first link click (`/invite/:token`, claim variant). The tokens are the
 * fictional demo links of the seeded wave 1. Adult, a person of 15, a person of 13, a link that no
 * longer works; the single consent box with its document dialogs by keyboard; reflow at 390 and
 * 320 px.
 */

const TOKENS = {
  adult: 'c1a10000000000000000000000000001',
  noBirthDate: 'c1a10000000000000000000000000002',
  minor15: 'c1a10000000000000000000000000003',
  minor13: 'c1a10000000000000000000000000004',
} as const;
const PASSWORD = 'Test!Claim2026';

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

async function throughAccount(page: Page) {
  await page.getByLabel('Phone').fill('+359 888 000 333');
  await page.getByRole('textbox', { name: 'Password', exact: true }).fill(PASSWORD);
  await page.getByRole('textbox', { name: 'Confirm password' }).fill(PASSWORD);
  await page.getByRole('button', { name: 'Continue' }).click();
}

async function acceptAndCreate(page: Page) {
  await page.getByRole('checkbox', { name: /terms of use/ }).check();
  await page.getByRole('button', { name: 'Create account' }).click();
}

async function confirmCodes(page: Page) {
  const notice = page.getByText('Simulated codes').locator('..').locator('..');
  const codes = await notice.getByText(/^\d{6}$/).allTextContents();
  // Email code only by default; the SMS step is walked when the build has it on.
  expect(codes).toHaveLength(process.env.E2E_PHONE_VERIFICATION === 'true' ? 2 : 1);
  await page.getByLabel(/^Code sent to [a-z]/).fill(codes[0] ?? '');
  if (codes[1]) await page.getByLabel(/^Code sent to \+359/).fill(codes[1]);
  await page.getByRole('button', { name: 'Confirm' }).click();
}

test('an adult claims the link, opens the account and is signed in', async ({ page }) => {
  const problems = collectConsoleProblems(page);
  await page.goto(`/invite/${TOKENS.adult}`);
  await expect(
    page.getByRole('heading', { level: 1, name: 'Open your DeMolay account' }),
  ).toBeVisible();
  await expect(page.getByText(/Hello, /)).toBeVisible();
  await expect(page.getByLabel(/Date of birth/)).toHaveCount(0);
  await expect(page.getByLabel(/Parent's email/)).toHaveCount(0);
  expect(await horizontalOverflow(page)).toBeLessThanOrEqual(0);
  await page.getByRole('button', { name: 'Continue' }).click();
  await throughAccount(page);
  await acceptAndCreate(page);
  await confirmCodes(page);
  // The account is active and signed in: the public sign-up page hands over to the app.
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
  await expect(page).not.toHaveURL(/\/(login|signup|invite)/);
  expect(problems).toEqual([]);
});

test('a person of 15 gives a parent email and ends waiting for the parent', async ({ page }) => {
  const problems = collectConsoleProblems(page);
  await page.goto(`/invite/${TOKENS.minor15}`);
  await expect(page.getByText(/a parent will get an email from us/)).toBeVisible();
  await page.getByRole('button', { name: 'Continue' }).click();
  await expect(page.getByLabel(/Parent's email/)).toBeFocused();
  await page.getByLabel(/Parent's email/).fill('parent.person@example.org');
  await page.getByRole('button', { name: 'Continue' }).click();
  await throughAccount(page);
  await acceptAndCreate(page);
  await confirmCodes(page);
  await expect(page.getByText('Waiting for your parent')).toBeVisible();
  await expect(page.getByText(/an address on example\.org/)).toBeVisible();
  await expect(page.getByText('parent.person')).toHaveCount(0);
  await expect(page.getByRole('link', { name: 'Open the app' })).toHaveCount(0);
  expect(problems).toEqual([]);
});

test('a person of 13 says a parent confirms the consent and ends waiting', async ({ page }) => {
  const problems = collectConsoleProblems(page);
  await page.goto(`/invite/${TOKENS.minor13}`);
  await page.getByLabel(/Parent's email/).fill('parent.thirteen@example.org');
  await page.getByRole('button', { name: 'Continue' }).click();
  await throughAccount(page);
  await expect(page.getByText(/a parent will confirm this for you/)).toBeVisible();
  await acceptAndCreate(page);
  await confirmCodes(page);
  await expect(page.getByText('Waiting for your parent')).toBeVisible();
  expect(problems).toEqual([]);
});

test('a link that was already used shows one neutral message', async ({ page }) => {
  const problems = collectConsoleProblems(page);
  await page.goto(`/invite/${TOKENS.minor13}`);
  await page.getByLabel(/Parent's email/).fill('parent.used@example.org');
  await page.getByRole('button', { name: 'Continue' }).click();
  await throughAccount(page);
  await acceptAndCreate(page);
  await confirmCodes(page);
  await expect(page.getByText('Waiting for your parent')).toBeVisible();

  await page.goto(`/invite/${TOKENS.minor13}`);
  await expect(page.getByText("This link doesn't work")).toBeVisible();
  await expect(page.getByText(/Ask your chapter or the national office/)).toBeVisible();
  await page.goto(`/invite/${'f'.repeat(32)}`);
  await expect(page.getByText("This link doesn't work")).toBeVisible();
  // The console shows the 404-like refusals of the mock only as handled errors, never as page errors.
  expect(problems.filter((p) => p.startsWith('pageerror'))).toEqual([]);
});

test('the consent documents open by keyboard and return focus; the box stays unticked', async ({
  page,
}) => {
  await page.goto(`/invite/${TOKENS.adult}`);
  await page.getByRole('button', { name: 'Continue' }).click();
  await throughAccount(page);
  const link = page.getByRole('button', { name: 'terms of use' });
  await link.focus();
  await page.keyboard.press('Enter');
  const dialog = page.getByRole('dialog');
  await expect(dialog).toBeVisible();
  await expect(dialog.getByText(/Version \d{4}-\d{2}\./)).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
  await expect(link).toBeFocused();
  await expect(page.getByRole('checkbox', { name: /terms of use/ })).not.toBeChecked();

  // Unchecked: submit is refused and focus goes to the box.
  await page.getByRole('button', { name: 'Create account' }).click();
  await expect(page.getByRole('checkbox', { name: /terms of use/ })).toBeFocused();
});

for (const width of [390, 320]) {
  test(`every claim step reflows at ${width} px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 800 });
    await page.goto(`/invite/${TOKENS.noBirthDate}`);
    await expect(page.getByLabel(/Date of birth/)).toBeVisible();
    expect(await horizontalOverflow(page)).toBeLessThanOrEqual(0);
    await page.getByLabel(/Date of birth/).fill('2010-03-20');
    await expect(page.getByLabel(/Parent's email/)).toBeVisible();
    expect(await horizontalOverflow(page)).toBeLessThanOrEqual(0);
    await page.getByLabel(/Parent's email/).fill('parent.reflow@example.org');
    await page.getByRole('button', { name: 'Continue' }).click();
    await expect(page.getByLabel('Phone')).toBeVisible();
    expect(await horizontalOverflow(page)).toBeLessThanOrEqual(0);
    await throughAccount(page);
    await expect(page.getByRole('checkbox', { name: /terms of use/ })).toBeVisible();
    expect(await horizontalOverflow(page)).toBeLessThanOrEqual(0);
  });
}
