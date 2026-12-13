import { expect, test, type Page } from '@playwright/test';

/**
 * Notifications: list, filters, read state, "Mark all as read", preferences and per-persona links.
 * The mock database lives in the tab's session storage, so it survives reloads and sign-out/in.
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

/** The navigation link (sidebar or bottom bar) whose name carries the unread count. */
const navLink = (page: Page, unread: number) =>
  page.getByRole('link', { name: new RegExp(`^Notifications.*\\b${unread} unread`) });

test('a member reads, filters and clears their notifications, then saves preferences', async ({
  page,
}) => {
  const problems = collectConsoleProblems(page);
  await signIn(page, 'member.demo', 'Demo!Member2026');

  await expect(navLink(page, 5)).toBeVisible();
  await navLink(page, 5).click();
  await expect(page).toHaveURL(/\/notifications$/);
  await expect(page.getByRole('heading', { level: 1, name: 'Notifications' })).toBeVisible();
  const list = page.getByRole('list', { name: 'Your notifications' });
  await expect(list.getByRole('listitem')).toHaveCount(13);
  await expectNoHorizontalScroll(page);
  await page.setViewportSize({ width: 320, height: 700 });
  await expectNoHorizontalScroll(page);
  await page.setViewportSize({ width: 1280, height: 900 });

  // Filters live in the URL and survive a reload.
  await page.getByRole('radio', { name: 'Unread' }).click();
  await expect(page).toHaveURL(/unread=1/);
  await expect(list.getByRole('listitem')).toHaveCount(5);
  await page.reload();
  await expect(list.getByRole('listitem')).toHaveCount(5);

  // Opening the installation reminder marks it read and lands on the event.
  await list.getByRole('link', { name: /Reply soon: Installation of officers/ }).click();
  await expect(page).toHaveURL(/\/events\/ev-ch1-installation$/);
  await expect(navLink(page, 4)).toBeVisible();

  await page.goto('/notifications');
  await page.getByRole('button', { name: 'Mark all as read' }).click();
  await expect(page.getByText('All notifications are marked as read.')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Mark all as read' })).toBeDisabled();
  await expect(page.getByRole('link', { name: /^Notifications$/ })).toBeVisible();

  // Preferences: email off for Announcements, digest daily, persists across reload.
  await page.goto('/notifications?tab=preferences');
  await expect(page.getByRole('heading', { name: 'Notification preferences' })).toBeVisible();
  await page.getByRole('switch', { name: 'By email: Announcements' }).click();
  await page.getByRole('combobox', { name: 'Email digest' }).click();
  await page.getByRole('option', { name: 'Daily' }).click();
  await page.getByRole('button', { name: 'Save preferences' }).click();
  await expect(page.getByText('Notification preferences saved.')).toBeVisible();
  await page.reload();
  await expect(page.getByRole('switch', { name: 'By email: Announcements' })).not.toBeChecked();
  await expect(page.getByRole('combobox', { name: 'Email digest' })).toHaveText('Daily');
  await expect(page.getByRole('switch', { name: 'In the app: Account' })).toBeDisabled();
  await expectNoHorizontalScroll(page);

  // Bulgarian category names.
  await page.goto('/more');
  await page
    .getByRole('radio', { name: /Български/ })
    .first()
    .click();
  await expect(page.locator('html')).toHaveAttribute('lang', 'bg');
  await page.goto('/notifications?category=events');
  await expect(page.getByRole('combobox', { name: 'Категория' })).toHaveText('Събития');
  expect(problems).toEqual([]);
});

test('an officer follows an approvals notification into the content editor', async ({ page }) => {
  const problems = collectConsoleProblems(page);
  await signIn(page, 'officer.demo', 'Demo!Officer2026');
  await page.goto('/notifications?category=approvals');
  await page
    .getByRole('list', { name: 'Your notifications' })
    .getByRole('link', { name: /Bowling night for members/ })
    .click();
  await expect(page).toHaveURL(/\/content\/ann-ch1-returned-bowling\/edit$/);
  expect(problems).toEqual([]);
});

test('a parent sees the empty state and can save preferences', async ({ page }) => {
  const problems = collectConsoleProblems(page);
  await signIn(page, 'parent.demo', 'Demo!Parent2026');
  await page.goto('/notifications');
  await expect(page.getByText("You're all caught up")).toBeVisible();
  await expectNoHorizontalScroll(page);
  await page.getByRole('tab', { name: 'Preferences' }).click();
  await page.getByRole('switch', { name: 'By email: Events' }).click();
  await page.getByRole('button', { name: 'Save preferences' }).click();
  await expect(page.getByText('Notification preferences saved.')).toBeVisible();
  await page.setViewportSize({ width: 320, height: 700 });
  await expectNoHorizontalScroll(page);
  expect(problems).toEqual([]);
});
