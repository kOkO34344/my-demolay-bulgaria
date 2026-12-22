import { expect, test, type Page } from '@playwright/test';

/**
 * Members roster (M2a.5): staff search the roster, open the drawer, change an account status with a
 * reason and see the audit trail; the right people are kept out. The mock database lives in the
 * tab's session storage, so it survives signing out and in again within one test.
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

async function signOut(page: Page) {
  await page.goto('/more');
  await page.getByRole('main').getByRole('button', { name: 'Sign out' }).click();
  await expect(page).toHaveURL(/\/login$/);
}

/** No horizontal scroll at the current viewport. */
async function expectNoHorizontalScroll(page: Page) {
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  expect(overflow).toBeLessThanOrEqual(0);
}

const rosterRows = (page: Page) => page.getByRole('table', { name: 'Members' }).getByRole('row');

test('the Chairman expels a suspended member, who can then no longer sign in', async ({ page }) => {
  const problems = collectConsoleProblems(page);
  await signIn(page, 'advisor.demo', 'Demo!Advisor2026');
  await page.goto('/members');
  await expect(page.getByRole('heading', { level: 1, name: 'Member Management' })).toBeVisible();

  await page.getByRole('searchbox', { name: 'Search members by name or position' }).fill('Simeon');
  await expect(page.getByText('1 member', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: /Simeon Atanasov/ }).click();
  const drawer = page.getByRole('dialog', { name: 'Simeon Atanasov' });
  await expect(page).toHaveURL(/member=u-s10/);
  await expect(drawer.getByRole('button', { name: 'Reactivate Simeon Atanasov' })).toBeVisible();

  await drawer.getByRole('button', { name: 'Expel Simeon Atanasov' }).click();
  const dialog = page.getByRole('alertdialog', { name: 'Expel Simeon Atanasov?' });
  const reason = dialog.getByLabel('Reason');
  await expect(reason).toBeFocused();
  // The focused field is not covered by the fixed bottom bar.
  await expect(reason).toBeInViewport({ ratio: 1 });
  const covered = await reason.evaluate((node) => {
    const box = node.getBoundingClientRect();
    const top = document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2);
    return top !== node;
  });
  expect(covered).toBe(false);
  await reason.fill('x');
  await dialog.getByRole('button', { name: 'Expel' }).click();
  await expect(dialog.getByText('Give a reason of 5 to 300 characters.')).toBeVisible();
  await reason.fill('Repeated breach of the code of conduct.');
  await dialog.getByRole('button', { name: 'Expel' }).click();
  await expect(page.getByText('Simeon Atanasov was expelled.')).toBeVisible();
  await expect(drawer.getByText('Expelled').first()).toBeVisible();
  await expect(drawer.getByText(/Repeated breach of the code of conduct/)).toBeVisible();
  await expect(drawer.getByRole('button', { name: /^Reactivate/ })).toBeHidden();
  await signOut(page);

  await page.getByLabel('Username').fill('simeon.atanasov');
  await page.getByRole('textbox', { name: 'Password' }).fill('Demo!Suspended2026');
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page.getByText('This account cannot sign in. Contact your chapter.')).toBeVisible();
  await expect(page).toHaveURL(/\/login/);
  await page.getByRole('radio', { name: /Български/ }).click();
  await page.getByRole('button', { name: 'Вход' }).click();
  await expect(
    page.getByText('Този акаунт не може да влиза в системата. Свържете се с вашата обител.'),
  ).toBeVisible();
  expect(problems).toEqual([]);
});

test('the Chairman sees no private-data leak when opening a member', async ({ page }) => {
  const problems = collectConsoleProblems(page);
  await signIn(page, 'advisor.demo', 'Demo!Advisor2026');
  await page.goto('/members');
  await page.getByRole('searchbox', { name: 'Search members by name or position' }).fill('Plamen');
  await page.getByRole('button', { name: /Plamen Todorov/ }).click();
  const drawer = page.getByRole('dialog', { name: 'Plamen Todorov' });
  await expect(drawer.getByRole('heading', { name: 'Roles' })).toBeVisible();
  // Staff of the chapter may read contact details, but nothing is shown outside the drawer, and
  // the roster rows carry no email or username.
  await expect(page.locator('table')).not.toContainText('@');
  await expect(drawer.getByText('Username')).toHaveCount(0);
  await drawer.getByRole('button', { name: 'Close' }).first().click();
  await expect(page.getByRole('table', { name: 'Members' })).not.toContainText('@');
  await expect(page.getByRole('main')).not.toContainText('@');
  expect(problems).toEqual([]);
});

test('the Secretary sees only the chapter and the pending notice without actions', async ({
  page,
}) => {
  const problems = collectConsoleProblems(page);
  await signIn(page, 'officer.demo', 'Demo!Officer2026');
  await page.goto('/members');
  await expect(page.getByText('19 members', { exact: true })).toBeVisible();
  await expect(rosterRows(page)).toHaveCount(20);
  await expect(page.getByRole('combobox', { name: 'Chapter' })).toHaveCount(0);
  await expect(page.getByText('Tsvetan Bonev')).toHaveCount(0);

  await page.goto('/members?member=u-p06');
  await expect(page.getByText('Member not found')).toBeVisible();
  await expect(page.getByText('Tsvetan Bonev')).toHaveCount(0);

  await page.goto('/members?member=u-s11');
  const drawer = page.getByRole('dialog', { name: 'Lyubomir Nedelchev' });
  await expect(drawer.getByText('Waiting for national verification')).toBeVisible();
  await expect(drawer.getByRole('group', { name: 'Account status' })).toHaveCount(0);
  await expect(drawer.getByRole('link', { name: 'Open verification' })).toHaveCount(0);
  expect(problems).toEqual([]);
});

test('the administrator filters by chapter and opens the pending member', async ({ page }) => {
  const problems = collectConsoleProblems(page);
  await signIn(page, 'admin.demo', 'Demo!Admin2026');
  await page.goto('/members');
  await expect(page.getByText('40 members', { exact: true })).toBeVisible();
  await expect(rosterRows(page)).toHaveCount(26);

  await page.getByRole('combobox', { name: 'Chapter' }).click();
  await page.getByRole('option', { name: /Kapitan Petko Voyvoda/ }).click();
  await expect(page).toHaveURL(/chapter=ch-2/);
  await expect(page.getByRole('button', { name: /Tsvetan Bonev/ })).toBeVisible();

  await page.goto('/members?member=u-s11');
  const drawer = page.getByRole('dialog', { name: 'Lyubomir Nedelchev' });
  await expect(drawer.getByRole('link', { name: 'Open verification' })).toBeVisible();
  // Verification is the only way out of pending: no status button (alignment A2).
  await expect(drawer.getByRole('button', { name: 'Activate Lyubomir Nedelchev' })).toHaveCount(0);
  expect(problems).toEqual([]);
});

test('the National Coordinator is turned away from the roster', async ({ page }) => {
  const problems = collectConsoleProblems(page);
  await signIn(page, 'national.officer.demo', 'Demo!National2026');
  await page.goto('/members');
  await expect(page.getByText("You don't have access to this page")).toBeVisible();
  await expect(page.getByRole('table', { name: 'Members' })).toHaveCount(0);
  expect(problems).toEqual([]);
});

test('the roster and the drawer do not scroll sideways at 390 and 320 px', async ({ page }) => {
  const problems = collectConsoleProblems(page);
  await signIn(page, 'admin.demo', 'Demo!Admin2026');
  for (const width of [390, 320]) {
    await page.setViewportSize({ width, height: 844 });
    await page.goto('/members');
    await expect(page.getByText('40 members', { exact: true })).toBeVisible();
    await expectNoHorizontalScroll(page);
    await page.goto('/members?member=u-s10');
    await expect(page.getByRole('dialog', { name: 'Simeon Atanasov' })).toBeVisible();
    await expectNoHorizontalScroll(page);
  }
  expect(problems).toEqual([]);
});
