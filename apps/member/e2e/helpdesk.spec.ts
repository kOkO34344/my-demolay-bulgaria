import { expect, test, type Locator, type Page } from '@playwright/test';

/**
 * Helpdesk (M2b.2): raise a ticket, answer it from the queue, follow the notifications, keep the
 * queue away from people who do not answer, work by keyboard and in Bulgarian. The mock database
 * lives in the tab's session storage, so it survives signing out and in again within one test.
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

async function expectNoHorizontalScroll(page: Page) {
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  expect(overflow).toBeLessThanOrEqual(0);
}

const focusIsInside = (overlay: Locator) =>
  overlay.evaluate((element) => element.contains(document.activeElement));

async function expectFocusTrapped(page: Page, overlay: Locator, presses = 12) {
  await expect.poll(() => focusIsInside(overlay)).toBe(true);
  for (let i = 0; i < presses; i++) {
    await page.keyboard.press(i % 5 === 4 ? 'Shift+Tab' : 'Tab');
    expect(await focusIsInside(overlay)).toBe(true);
  }
}

const MEMBER = ['member.demo', 'Demo!Member2026'] as const;
const PARENT = ['parent.demo', 'Demo!Parent2026'] as const;
const COORDINATOR = ['national.officer.demo', 'Demo!National2026'] as const;
const ADMIN = ['admin.demo', 'Demo!Admin2026'] as const;

/** Raises a ticket from /helpdesk; the drawer opens on it. */
async function raiseTicket(page: Page, category: string, subject: string, body: string) {
  await page.goto('/helpdesk');
  await page.getByRole('button', { name: 'New ticket' }).click();
  const dialog = page.getByRole('dialog', { name: 'New ticket' });
  await dialog.getByRole('combobox', { name: /What is it about/ }).click();
  await page.getByRole('option', { name: category }).click();
  await dialog.getByRole('textbox', { name: /Subject/ }).fill(subject);
  await dialog.getByRole('textbox', { name: /Message/ }).fill(body);
  await dialog.getByRole('button', { name: 'Send ticket' }).click();
  const drawer = page.getByRole('dialog', { name: subject });
  await expect(drawer).toBeVisible();
  await expect(page).toHaveURL(/\/helpdesk\?ticket=/);
  return drawer;
}

async function followNotification(page: Page, title: RegExp) {
  await page.goto('/notifications');
  await page
    .getByRole('list', { name: 'Your notifications' })
    .getByRole('link', { name: title })
    .first()
    .click();
}

test('a ticket travels from the member to the helpdesk and back', async ({ page }) => {
  const problems = collectConsoleProblems(page);
  await signIn(page, ...MEMBER);
  const drawer = await raiseTicket(
    page,
    'My account or sign-in',
    'I cannot change my phone number',
    'The change does not save.',
  );
  await expect(drawer.getByText('Open').first()).toBeVisible();
  await signOut(page);

  // The coordinator answers nationally and has the notification too.
  await signIn(page, ...COORDINATOR);
  await page.goto('/notifications');
  await expect(
    page
      .getByRole('list', { name: 'Your notifications' })
      .getByRole('link', { name: /A new helpdesk ticket is waiting/ })
      .first(),
  ).toBeVisible();
  await signOut(page);

  await signIn(page, ...ADMIN);
  await followNotification(page, /A new helpdesk ticket is waiting/);
  await expect(page).toHaveURL(/\/helpdesk\/queue\?ticket=/);
  const staffDrawer = page.getByRole('dialog', { name: 'I cannot change my phone number' });
  await expect(staffDrawer).toBeVisible();
  await staffDrawer
    .getByRole('textbox', { name: 'Reply as the helpdesk' })
    .fill('Change it under Profile, then confirm the code.');
  await staffDrawer.getByRole('button', { name: 'Send reply' }).click();
  await expect(page.getByText('Your reply was sent.')).toBeVisible();
  await signOut(page);

  await signIn(page, ...MEMBER);
  await page.goto('/helpdesk');
  await expect(page.getByRole('button', { name: 'I cannot change my phone number' })).toBeVisible();
  await followNotification(page, /Your helpdesk ticket has an answer/);
  await expect(page).toHaveURL(/\/helpdesk\?ticket=/);
  const back = page.getByRole('dialog', { name: 'I cannot change my phone number' });
  await expect(back.getByText('Change it under Profile')).toBeVisible();
  await back.getByRole('textbox', { name: 'Your reply' }).fill('Thank you, it works.');
  await back.getByRole('button', { name: 'Send reply' }).click();
  await expect(back.getByText('Thank you, it works.')).toBeVisible();
  await back.getByRole('button', { name: 'Close ticket' }).click();
  await page.getByRole('alertdialog').getByRole('button', { name: 'Close ticket' }).click();
  await expect(back.getByText(/This ticket is closed/)).toBeVisible();
  expect(problems).toEqual([]);
});

test('a parent raises a ticket and has no queue', async ({ page }) => {
  const problems = collectConsoleProblems(page);
  await signIn(page, ...PARENT);
  // The More page lists Help once M2b.3 adds its account section; until then the sidebar and the
  // address are the ways in, so this test opens the page directly.
  await page.goto('/helpdesk');
  await expect(page.getByRole('heading', { level: 1, name: 'Help' })).toBeVisible();
  await expect(page.getByRole('button', { name: /Cannot sign in/ })).toBeHidden();
  await raiseTicket(page, 'My personal data', 'Wrong birth date', 'It shows the wrong year.');
  await page.goto('/helpdesk/queue');
  await expect(page.getByRole('heading', { name: /don't have access/ })).toBeVisible();
  expect(problems).toEqual([]);
});

test('an administrator cannot answer their own ticket; the coordinator reaches the queue', async ({
  page,
}) => {
  const problems = collectConsoleProblems(page);
  await signIn(page, ...ADMIN);
  const drawer = await raiseTicket(page, 'Something else', 'My own question', 'Just testing.');
  await expect(
    drawer.getByText('Someone else on the helpdesk must answer your own ticket'),
  ).toBeVisible();
  await expect(drawer.getByRole('textbox')).toHaveCount(0);
  await expect(drawer.getByRole('button', { name: 'Close ticket' })).toBeVisible();
  await signOut(page);

  await signIn(page, ...COORDINATOR);
  if (test.info().project.name === 'mobile') {
    await page.goto('/more');
    await page.getByRole('main').getByRole('link', { name: 'Helpdesk queue' }).click();
  } else {
    await page.goto('/');
    await page.getByRole('link', { name: 'Helpdesk queue' }).click();
  }
  await expect(page).toHaveURL(/\/helpdesk\/queue$/);
  await expect(page.getByRole('heading', { level: 1, name: 'Helpdesk queue' })).toBeVisible();
  await expect(page.getByText('3 open, 1 answered')).toBeVisible();
  await expect(page.getByRole('button', { name: 'My own question' })).toBeVisible();
  await expect(page.getByRole('button', { name: /Event date shown wrongly/ })).toBeVisible();
  expect(problems).toEqual([]);
});

test('the dialog, the drawer and the confirmation work by keyboard alone', async ({ page }) => {
  const problems = collectConsoleProblems(page);
  await signIn(page, ...MEMBER);
  await page.goto('/helpdesk');
  await expect(page.locator('h1')).toBeVisible();

  const add = page.getByRole('button', { name: 'New ticket' });
  await add.focus();
  await page.keyboard.press('Enter');
  const form = page.getByRole('dialog', { name: 'New ticket' });
  await expect(form).toBeVisible();
  await expectFocusTrapped(page, form);
  await page.keyboard.press('Escape');
  await expect(form).toBeHidden();
  await expect(add).toBeFocused();

  const row = page.getByRole('button', { name: /Cannot sign in after changing my phone/ }).first();
  await row.focus();
  await page.keyboard.press('Enter');
  const drawer = page.getByRole('dialog', { name: /Cannot sign in after changing my phone/ });
  await expect(drawer).toBeVisible();
  await expect(page).toHaveURL(/ticket=tk-member-login/);
  await expectFocusTrapped(page, drawer);

  const close = drawer.getByRole('button', { name: 'Close ticket' });
  await close.focus();
  await page.keyboard.press('Enter');
  const confirm = page.getByRole('alertdialog');
  await expect(confirm).toBeVisible();
  await expectFocusTrapped(page, confirm, 8);
  await page.keyboard.press('Escape');
  await expect(confirm).toBeHidden();
  await expect(close).toBeFocused();

  // The focused message field is not hidden behind the fixed bottom bar.
  const reply = drawer.getByRole('textbox', { name: 'Your reply' });
  await reply.focus();
  await expect(reply).toBeInViewport({ ratio: 1 });
  const covered = await reply.evaluate((node) => {
    const box = node.getBoundingClientRect();
    return document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2) !== node;
  });
  expect(covered).toBe(false);

  await page.keyboard.press('Escape');
  await expect(drawer).toBeHidden();
  await expect(page).toHaveURL(/\/helpdesk$/);
  await expect(row).toBeFocused();
  expect(problems).toEqual([]);
});

test('Bulgarian shows translated categories and statuses without horizontal scroll', async ({
  page,
}) => {
  const problems = collectConsoleProblems(page);
  await signIn(page, ...MEMBER);
  await page.goto('/more');
  await page
    .getByRole('radio', { name: /Български/ })
    .first()
    .click();
  await expect(page.locator('html')).toHaveAttribute('lang', 'bg');
  await page.goto('/helpdesk');
  await expect(page.getByRole('heading', { level: 1, name: 'Помощ' })).toBeVisible();
  await expect(page.getByText('Отговорена, твой ред')).toBeVisible();
  await expect(page.getByText('Моят профил или влизане')).toBeVisible();
  await expectNoHorizontalScroll(page);
  await page.setViewportSize({ width: 320, height: 700 });
  await expectNoHorizontalScroll(page);
  expect(problems).toEqual([]);
});
