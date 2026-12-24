import { expect, test, type Locator, type Page } from '@playwright/test';

/**
 * M2d.8: the review of a minor and the parent together, at /verification?view=minors as the system
 * administrator (`admin.demo`). A person of 15 claims with a parent email, the parent opens the
 * emailed link and makes an account, and the administrator reviews both by keyboard: Approve is
 * off until the pair is ready, Reject asks for a reason and says what happens. Reflow at 390, 360
 * and 320 px. The mock database lives in the tab's session storage; the fictional links are the
 * seeded wave-1 links.
 */

const MINOR15 = 'c1a10000000000000000000000000003';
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

async function noHorizontalScroll(page: Page) {
  const fits = () =>
    page.evaluate(
      () => document.documentElement.scrollWidth <= document.documentElement.clientWidth,
    );
  const size = page.viewportSize();
  for (const width of [390, 360, 320]) {
    await page.setViewportSize({ width, height: size?.height ?? 844 });
    expect(await fits(), `no horizontal scroll at ${width}px`).toBe(true);
  }
  await page.setViewportSize(size ?? { width: 390, height: 844 });
}

async function createAccount(page: Page) {
  await page.getByLabel('Phone').fill('+359 888 000 333');
  await page.getByRole('textbox', { name: 'Password', exact: true }).fill(PASSWORD);
  await page.getByRole('textbox', { name: 'Confirm password' }).fill(PASSWORD);
  await page.getByRole('button', { name: 'Continue' }).click();
  await page.getByRole('checkbox', { name: /terms of use/ }).check();
  await page.getByRole('checkbox', { name: /privacy notice/ }).check();
  await page.getByRole('button', { name: 'Create account' }).click();
  const notice = page.getByText('Simulated codes').locator('..').locator('..');
  const codes = await notice.getByText(/^\d{6}$/).allTextContents();
  // Email code only by default; the SMS step is walked when the build has it on.
  expect(codes).toHaveLength(process.env.E2E_PHONE_VERIFICATION === 'true' ? 2 : 1);
  await page.getByLabel(/^Code sent to [a-z]/).fill(codes[0] ?? '');
  if (codes[1]) await page.getByLabel(/^Code sent to \+359/).fill(codes[1]);
  await page.getByRole('button', { name: 'Confirm' }).click();
}

/** The parent link and the child's DeM ID, read from the tab's mock database (fictional data). */
async function parentLinkAndChildDemId(page: Page) {
  return page.evaluate(() => {
    const found = { token: '', demId: '' };
    const walk = (value: unknown) => {
      if (!value || typeof value !== 'object') return;
      const record = value as Record<string, unknown>;
      if (record.kind === 'minor_claim' && typeof record.token === 'string')
        found.token = record.token;
      if (typeof record.demId === 'string' && record.claimedUserId) found.demId = record.demId;
      Object.values(record).forEach(walk);
    };
    for (let i = 0; i < sessionStorage.length; i++) {
      try {
        walk(JSON.parse(sessionStorage.getItem(sessionStorage.key(i)!)!));
      } catch {
        // not JSON
      }
    }
    return found;
  });
}

async function childAndParentSignUp(page: Page) {
  await page.goto(`/invite/${MINOR15}`);
  await page.getByRole('button', { name: 'Continue' }).click();
  await page.getByLabel(/Parent's email/).fill('parent.person@example.org');
  await page.getByRole('button', { name: 'Continue' }).click();
  await createAccount(page);
  await expect(page.getByText('Waiting for your parent')).toBeVisible();

  const { token, demId } = await parentLinkAndChildDemId(page);
  expect(token).not.toBe('');
  await page.goto(`/invite/${token}`);
  await page.getByLabel('First name').fill('Pavel');
  await page.getByLabel('Last name').fill('Exampleov');
  await page.getByLabel('Date of birth').fill('1980-01-01');
  await page.getByLabel("Your child's DeM ID").fill(demId);
  await page.getByRole('button', { name: 'Continue' }).click();
  await createAccount(page);
}

/** Tab from where focus is until the control has it (at most 12 presses), then press Enter. */
async function activateByKeyboard(page: Page, control: Locator, press = true) {
  for (let presses = 0; presses < 12; presses += 1) {
    if (await control.evaluate((node) => node === document.activeElement)) break;
    await page.keyboard.press('Tab');
  }
  await expect(control).toBeFocused();
  if (press) await page.keyboard.press('Enter');
}

async function signInAsAdmin(page: Page) {
  await page.goto('/login');
  await page.getByLabel('Username').fill('admin.demo');
  await page.getByRole('textbox', { name: 'Password' }).fill('Demo!Admin2026');
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page).toHaveURL(/\/$/);
}

test('the administrator reviews a child and the parent together, by keyboard', async ({ page }) => {
  const problems = collectConsoleProblems(page);
  await childAndParentSignUp(page);
  await signInAsAdmin(page);

  await page.goto('/verification');
  const view = page.getByRole('radio', { name: 'Minors and parents' });
  await view.focus();
  await page.keyboard.press('Space');
  await expect(page).toHaveURL(/view=minors/);
  await expect(page.getByRole('heading', { level: 2, name: 'Minors and parents' })).toBeVisible();
  await expect(
    page.getByRole('status').filter({ hasText: /minors? (is|are) waiting/ }),
  ).toBeVisible();

  const card = page.getByTestId('minor-card').filter({ hasText: '15 years old' });
  await expect(card).toHaveCount(1);
  // Only a domain and an age: never a full email, a phone or a birth date.
  await expect(card).toContainText('example.org');
  await expect(card).not.toContainText('parent.person');
  await expect(card).not.toContainText('+359');
  await noHorizontalScroll(page);

  // Review both: both sides, Approve on only when ready; here the parent has an account.
  const review = card.getByRole('button', { name: /^Review both: / });
  await activateByKeyboard(page, review);
  const dialog = page.getByRole('dialog', { name: 'Review both accounts' });
  await expect(dialog).toBeVisible();
  await expect(dialog.getByRole('heading', { name: 'Child' })).toBeVisible();
  await expect(dialog.getByRole('heading', { name: 'Parent' })).toBeVisible();

  // Reject: it says what happens, needs a reason, and Escape leaves everything as it was.
  await activateByKeyboard(page, dialog.getByRole('button', { name: 'Reject both' }));
  const confirm = page.getByRole('alertdialog', { name: 'Reject both signups?' });
  await expect(confirm).toContainText('record stays and can be claimed again');
  await expect(confirm.getByRole('button', { name: 'Reject both' })).toBeDisabled();
  // Cancel by keyboard: nothing is decided and the review stays open.
  await activateByKeyboard(page, confirm.getByRole('button', { name: 'Cancel' }));
  await expect(confirm).toBeHidden();
  await expect(dialog).toBeVisible();

  // Approve both: the pair leaves the list.
  await activateByKeyboard(page, dialog.getByRole('button', { name: 'Approve both' }));
  const approve = page.getByRole('alertdialog', { name: 'Approve both accounts?' });
  await expect(approve).toContainText('Both accounts become active');
  await activateByKeyboard(page, approve.getByRole('button', { name: 'Approve both' }));
  // Only the seeded self-signup 14-year-old is left.
  await expect(page.getByTestId('minor-card')).toHaveCount(1);
  await expect(page.getByTestId('minor-card')).toContainText('Lyubomir Nedelchev');
  // The decided pair is gone: focus returns to the list heading, not to the page.
  await expect(page.getByRole('heading', { level: 2, name: 'Minors and parents' })).toBeFocused();
  expect(problems).toEqual([]);
});

test('Escape closes only the confirmation on top, never the review sheet beneath it', async ({
  page,
}, testInfo) => {
  // The review is a bottom sheet on a phone (vaul) and a dialog on a desktop: both must stack.
  const problems = collectConsoleProblems(page);
  await childAndParentSignUp(page);
  await signInAsAdmin(page);
  await page.goto('/verification?view=minors');
  const card = page.getByTestId('minor-card').filter({ hasText: '15 years old' });
  await card.getByRole('button', { name: /^Review both: / }).click();
  const dialog = page.getByRole('dialog', { name: 'Review both accounts' });
  await expect(dialog).toBeVisible();

  await activateByKeyboard(page, dialog.getByRole('button', { name: 'Reject both' }));
  const confirm = page.getByRole('alertdialog', { name: 'Reject both signups?' });
  await expect(confirm).toBeVisible();
  // Reach the confirmation with Tab, as a keyboard user does: focus inside it means it is ready.
  await activateByKeyboard(page, confirm.getByRole('button', { name: 'Cancel' }), false);
  await page.keyboard.press('Escape');
  await expect(confirm).toBeHidden();
  await expect(dialog, `${testInfo.project.name}: the review stays open`).toBeVisible();

  // A second Escape now closes the review itself.
  await page.keyboard.press('Escape');
  await expect(dialog).toBeHidden();
  expect(problems).toEqual([]);
});

test('a rejection needs a reason and ends both signups', async ({ page }) => {
  const problems = collectConsoleProblems(page);
  await page.goto(`/invite/${MINOR15}`);
  await page.getByRole('button', { name: 'Continue' }).click();
  await page.getByLabel(/Parent's email/).fill('parent.person@example.org');
  await page.getByRole('button', { name: 'Continue' }).click();
  await createAccount(page);
  await expect(page.getByText('Waiting for your parent')).toBeVisible();
  await signInAsAdmin(page);

  await page.goto('/verification?view=minors');
  // The demo seed's self-signup 14-year-old (Lyubomir) waits in this list too; the test reviews the other card.
  const card = page.getByTestId('minor-card').filter({ hasText: '15 years old' });
  await expect(card).toContainText('Waiting for the parent');
  await card.getByRole('button', { name: /^Review both: / }).click();
  const dialog = page.getByRole('dialog', { name: 'Review both accounts' });
  // The review fits at 390, 360 and 320 px (it becomes a sheet and back; clicks wait for it).
  await noHorizontalScroll(page);
  // Nothing can be approved before the parent has an account.
  await expect(dialog.getByRole('button', { name: 'Approve both' })).toBeDisabled();
  await dialog.getByRole('button', { name: 'Reject both' }).click();
  const confirm = page.getByRole('alertdialog', { name: 'Reject both signups?' });
  await confirm.getByRole('textbox').fill('Not a member of the family');
  await confirm.getByRole('button', { name: 'Reject both' }).click();
  // Only the seeded self-signup 14-year-old is left.
  await expect(page.getByTestId('minor-card')).toHaveCount(1);
  await expect(page.getByTestId('minor-card')).toContainText('Lyubomir Nedelchev');
  expect(problems).toEqual([]);
});

test('the parent screen shows the consent step and fits at 320 px', async ({ page }) => {
  const problems = collectConsoleProblems(page);
  await page.goto('/login');
  await page.getByLabel('Username').fill('parent.demo');
  await page.getByRole('textbox', { name: 'Password' }).fill('Demo!Parent2026');
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page).toHaveURL(/\/$/);
  await page.goto('/welcome?step=parent-consent');
  await expect(page.getByRole('heading', { name: "Parent's confirmation" })).toBeVisible();
  await expect(page.getByText(/This is what your child is waiting for/)).toBeVisible();
  await noHorizontalScroll(page);
  expect(problems).toEqual([]);
});
