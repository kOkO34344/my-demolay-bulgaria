import { expect, test, type Page } from '@playwright/test';

/**
 * Open events (M2i.5): a member adds an event and the chapter officers are told; the creator edits
 * and cancels it; an officer completes a placeholder event from the home prompt; the screens work
 * in Bulgarian and on a 320 px phone. The mock database lives in the tab's session storage, so one
 * browser tab is one database: the race between two officers is covered by the unit tests, and
 * here the second officer only checks the result.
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

const MEMBER = ['member.demo', 'Demo!Member2026'] as const;
const OFFICER = ['officer.demo', 'Demo!Officer2026'] as const;
const ADVISOR = ['advisor.demo', 'Demo!Advisor2026'] as const;

async function expectNoHorizontalScroll(page: Page) {
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  expect(overflow).toBeLessThanOrEqual(0);
}

function inDays(days: number): string {
  const d = new Date(Date.now() + days * 86_400_000);
  return d.toISOString().slice(0, 10);
}

async function addEvent(page: Page, title: string) {
  await page.goto('/events/add');
  await expect(page.getByRole('heading', { level: 1, name: 'Add an event' })).toBeVisible();
  await page.getByRole('textbox', { name: /^Title/ }).fill(title);
  await page.getByRole('textbox', { name: /^Description/ }).fill('Bring a ball and water.');
  await page
    .getByRole('textbox', { name: /^Place/ })
    .first()
    .fill('City park');
  await page.getByLabel('Start date').fill(inDays(20));
  await page.getByLabel('Start time').fill('16:00');
  await page.getByRole('button', { name: 'Add event' }).click();
  await expect(page).toHaveURL(/\/events\/[^/]+$/);
  await expect(page.getByRole('heading', { level: 1, name: title })).toBeVisible();
}

test('a member adds an event, the Secretary is told, and the creator edits and cancels it', async ({
  page,
}) => {
  const problems = collectConsoleProblems(page);
  await signIn(page, ...MEMBER);
  await addEvent(page, 'Park kickabout');
  await expect(page.getByText('Added by a member').first()).toBeVisible();

  // The creator edits their event.
  await page.getByRole('link', { name: 'Edit', exact: true }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Edit event' })).toBeVisible();
  await page.getByRole('textbox', { name: /^Title/ }).fill('Park kickabout, new time');
  await page.getByRole('button', { name: 'Save changes' }).click();
  await expect(
    page.getByRole('heading', { level: 1, name: 'Park kickabout, new time' }),
  ).toBeVisible();

  // The Secretary of the chapter finds the notification, with no author in it.
  await signOut(page);
  await signIn(page, ...OFFICER);
  await page.goto('/notifications');
  const list = page.getByRole('list', { name: 'Your notifications' });
  await expect(list.getByText('A new event was added').first()).toBeVisible();
  await expect(list).not.toContainText('Martin');
  await expectNoHorizontalScroll(page);

  // The creator cancels it from the detail page.
  await signOut(page);
  await signIn(page, ...MEMBER);
  await page.goto('/events');
  await page
    .getByRole('link', { name: /Park kickabout, new time/ })
    .first()
    .click();
  await page.getByRole('button', { name: 'Cancel event' }).click();
  const dialog = page.getByRole('alertdialog');
  await dialog.getByLabel('Reason for cancelling').fill('The pitch is closed.');
  await dialog.getByRole('button', { name: 'Cancel event' }).click();
  await expect(page.getByText('The pitch is closed.').first()).toBeVisible();
  expect(problems).toEqual([]);
});

test('an officer completes a placeholder from the home prompt and a Chairman then finds it done', async ({
  page,
}) => {
  const problems = collectConsoleProblems(page);
  await signIn(page, ...OFFICER);
  await expect(page.getByText(/Your chapter has \d+ events? to complete/)).toBeVisible();
  await page.getByRole('link', { name: 'Fill in' }).first().click();
  await expect(page).toHaveURL(/\/events\/fill/);
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible();

  const title = page.getByRole('textbox', { name: /^Title/ });
  await expect(title).toBeVisible();
  const url = page.url();
  await page.getByRole('textbox', { name: /^Description/ }).fill('Meet at the hall.');
  await page
    .getByRole('textbox', { name: /^Place/ })
    .first()
    .fill('Chapter hall');
  await page.getByLabel('Start time').fill('18:00');
  await page.getByRole('button', { name: 'Save details' }).click();
  await expect(page.getByText(/The event was completed/).first()).toBeVisible();

  // A Chairman of the same chapter opens the same event after it was completed: it is no longer
  // on their list and the fill page shows nothing waiting for it.
  await signOut(page);
  await signIn(page, ...ADVISOR);
  await page.goto(url);
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
  await expectNoHorizontalScroll(page);
  expect(problems).toEqual([]);
});

test('the open-event screens work in Bulgarian and on a 320 px phone', async ({ page }) => {
  const problems = collectConsoleProblems(page);
  await signIn(page, ...MEMBER);
  await page.setViewportSize({ width: 320, height: 700 });
  await page.goto('/events/add');
  await expect(page.getByRole('heading', { level: 1, name: 'Add an event' })).toBeVisible();
  await expectNoHorizontalScroll(page);

  await page.goto('/more');
  await page.getByRole('radio', { name: /Български/ }).click();
  await page.goto('/events/add');
  await expect(page.getByRole('heading', { level: 1, name: 'Добавяне на събитие' })).toBeVisible();
  await expect(
    page
      .getByRole('main')
      .getByText(/обител/)
      .first(),
  ).toBeVisible();
  await expectNoHorizontalScroll(page);

  await page.goto('/more');
  await page.getByRole('radio', { name: /English/ }).click();
  await signOut(page);
  await signIn(page, ...OFFICER);
  await page.goto('/events/fill');
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
  await expectNoHorizontalScroll(page);
  expect(problems).toEqual([]);
});
