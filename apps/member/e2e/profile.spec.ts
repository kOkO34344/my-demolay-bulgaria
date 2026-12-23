import { expect, test, type Page } from '@playwright/test';

/**
 * Own profile: bio, verified phone change, privacy, password change, per-persona views and anchors.
 * The mock database lives in the tab's session storage, so it survives sign-out and sign-in.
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

async function expectNoHorizontalScroll(page: Page) {
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  expect(overflow).toBeLessThanOrEqual(0);
}

/** Opens Profile from the user menu (desktop) or the More page (phone, no header menu). */
async function openProfile(page: Page) {
  const menu = page.getByRole('button', { name: /Martin Georgiev/ });
  if (await menu.isVisible()) {
    await menu.click();
    await page.getByRole('menuitem', { name: 'Profile & settings' }).click();
  } else {
    await page.goto('/more');
    await page
      .getByRole('main')
      .getByRole('link', { name: /Profile & settings/ })
      .click();
  }
  await expect(page).toHaveURL(/\/profile$/);
}

async function signOut(page: Page) {
  await page.goto('/more');
  await page.getByRole('main').getByRole('button', { name: 'Sign out' }).click();
  await expect(page).toHaveURL(/\/login$/);
}

/** The SMS code step is walked only when the build has it on (see playwright.config.ts). */
const SMS_ON = process.env.E2E_PHONE_VERIFICATION === 'true';

test('a member edits the bio, confirms a new phone number and changes the password', async ({
  page,
}) => {
  const problems = collectConsoleProblems(page);
  await signIn(page, 'member.demo', 'Demo!Member2026');

  await openProfile(page);
  await expect(page.getByRole('heading', { level: 1, name: 'Profile' })).toBeVisible();
  await expectNoHorizontalScroll(page);
  await page.setViewportSize({ width: 320, height: 700 });
  await expectNoHorizontalScroll(page);
  await page.setViewportSize({ width: 1280, height: 900 });

  // Bio.
  const save = page.getByRole('button', { name: 'Save changes' });
  await expect(save).toBeDisabled();
  await page.getByRole('textbox', { name: /About me/ }).fill('Robotics and football.');
  await save.click();
  await expect(page.getByText('Your profile was saved.')).toBeVisible();

  await page.getByRole('textbox', { name: 'New phone number' }).fill('+359 000 000 999');
  if (SMS_ON) {
    // The new number waits for its code, the old one stays verified.
    await page.getByRole('button', { name: 'Send a code' }).click();
    await expect(page.getByText('Waiting for confirmation')).toBeVisible();
    await expect(page.getByText('Verified', { exact: true })).toBeVisible();
    const demo = await page.getByText(/^Demo code: \d{6}$/).textContent();
    const code = /\d{6}/.exec(demo ?? '')?.[0] ?? '';
    const codeField = page.getByRole('textbox', { name: /Confirmation code/ });
    await expect(codeField).toHaveAttribute('autocomplete', 'one-time-code');
    await codeField.fill(code);
    await page.getByRole('button', { name: 'Confirm number' }).click();
    await expect(page.getByText('Waiting for confirmation')).toHaveCount(0);
  } else {
    // Email code only: the number is saved at once and marked unverified.
    await expect(page.getByRole('button', { name: 'Send a code' })).toHaveCount(0);
    await page.getByRole('button', { name: 'Save number' }).click();
    await expect(page.getByText('Your phone number was saved. It is not verified.')).toBeVisible();
    await expect(page.getByText('Not verified', { exact: true })).toBeVisible();
  }
  await expect(page.getByText('+359 000 000 999')).toBeVisible();

  // Directory visibility.
  const directory = page.getByRole('switch', { name: 'Show me in the chapter directory' });
  await expect(directory).toBeChecked();
  await directory.click();
  await page.getByRole('button', { name: 'Save privacy settings' }).click();
  await expect(page.getByText('Your privacy settings were saved.')).toBeVisible();

  // Password: the old one stops working.
  await page.getByLabel('Current password').fill('Demo!Member2026');
  await page.getByLabel('New password', { exact: true }).fill('New!Password2026');
  await page.getByLabel('Confirm new password').fill('New!Password2026');
  await page.getByRole('button', { name: 'Change password' }).click();
  await expect(page.getByText(/Your password was changed/)).toBeVisible();

  await signOut(page);

  await page.getByLabel('Username').fill('member.demo');
  await page.getByRole('textbox', { name: 'Password' }).fill('Demo!Member2026');
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page.getByRole('alert').first()).toBeVisible();
  await page.getByRole('textbox', { name: 'Password' }).fill('New!Password2026');
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page).toHaveURL(/\/$/);

  // The bio and the directory choice survived the sign-out.
  await page.goto('/profile');
  await expect(page.getByRole('textbox', { name: /About me/ })).toHaveValue(
    'Robotics and football.',
  );
  await expect(
    page.getByRole('switch', { name: 'Show me in the chapter directory' }),
  ).not.toBeChecked();

  // Only the expected sign-in failure is allowed to log a problem.
  expect(problems.filter((p) => !/401|403/.test(p))).toEqual([]);
});

test('a parent has no DeMolay ID and no directory switch, and sees the child by name only', async ({
  page,
}) => {
  const problems = collectConsoleProblems(page);
  await signIn(page, 'parent.demo', 'Demo!Parent2026');
  await page.goto('/profile');
  await expect(page.getByRole('heading', { level: 1, name: 'Profile' })).toBeVisible();
  await expect(page.getByText('DeMolay ID')).toHaveCount(0);
  await expect(page.getByRole('switch')).toHaveCount(0);
  await expect(page.getByText('Your children')).toBeVisible();
  await expect(page.getByText('Martin Georgiev')).toBeVisible();
  await expect(page.getByText('member.demo')).toHaveCount(0);
  for (const width of [390, 320]) {
    await page.setViewportSize({ width, height: 844 });
    await expectNoHorizontalScroll(page);
  }
  expect(problems).toEqual([]);
});

test('/profile#security scrolls to the security section', async ({ page }) => {
  const problems = collectConsoleProblems(page);
  await signIn(page, 'officer.demo', 'Demo!Officer2026');
  await page.goto('/profile#security');
  const security = page.locator('#security');
  await expect(security).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Change password' })).toBeInViewport();
  expect(problems).toEqual([]);
});

test('a focused password field is not hidden behind the bottom bar on a phone', async ({
  page,
}) => {
  await signIn(page, 'member.demo', 'Demo!Member2026');
  await page.setViewportSize({ width: 390, height: 700 });
  await page.goto('/profile');
  const field = page.getByLabel('Confirm new password');
  await field.focus();
  await expect(field).toBeInViewport();
  const box = await field.boundingBox();
  const nav = page.getByRole('navigation').last();
  const navBox = await nav.boundingBox();
  if (box && navBox && navBox.y > 300) expect(box.y + box.height).toBeLessThanOrEqual(navBox.y);
});
