import { expect, test, type Page } from '@playwright/test';

/** M2b.4: the attendance sheet. Every test starts from the seeded store (fresh browser context). */

const OFFICER = { username: 'officer.demo', password: 'Demo!Officer2026' };
const ADVISOR = { username: 'advisor.demo', password: 'Demo!Advisor2026' };
const TREASURER = { username: 'treasurer.demo', password: 'Demo!Treasurer2026' };
const PARENT = { username: 'parent.demo', password: 'Demo!Parent2026' };

const PARENTS_EVENING = '/events/ev-ch1-past-parents-evening/attendance';

function collectConsoleProblems(page: Page): string[] {
  const problems: string[] = [];
  page.on('console', (message) => {
    if (message.type() === 'error' || message.type() === 'warning')
      problems.push(`${message.type()}: ${message.text()}`);
  });
  page.on('pageerror', (error) => problems.push(`pageerror: ${error.message}`));
  return problems;
}

async function signIn(page: Page, who: { username: string; password: string }) {
  await page.goto('/login');
  await page.getByLabel('Username').fill(who.username);
  await page.getByRole('textbox', { name: 'Password' }).fill(who.password);
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page).toHaveURL(/\/$/);
}

async function noHorizontalScroll(page: Page) {
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  expect(overflow).toBeLessThanOrEqual(0);
}

test.describe('attendance sheet', () => {
  test('the officer opens the notification, marks everyone and the values persist', async ({
    page,
  }) => {
    const problems = collectConsoleProblems(page);
    await signIn(page, OFFICER);
    await page.goto('/notifications');
    await page
      .getByRole('list', { name: 'Your notifications' })
      .getByRole('link', { name: /Attendance not recorded/ })
      .first()
      .click();
    await expect(page).toHaveURL(/\/events\/ev-ch1-past-parents-evening\/attendance$/);
    await expect(page.getByRole('list', { name: 'Attendance sheet' })).toBeVisible();

    await page.getByRole('button', { name: 'Mark everyone who replied going as present' }).click();
    await page.getByRole('button', { name: 'Mark everyone not yet marked as absent' }).click();
    await expect(page.getByTestId('summary-unmarked')).toContainText('0');
    await page.getByRole('button', { name: /^Save attendance \(\d+ changes\)$/ }).click();
    await expect(page.getByText(/Attendance saved for \d+ people/).first()).toBeVisible();
    await expect(page.getByTestId('summary-unmarked')).toContainText('0');

    await page.reload();
    await expect(page.getByRole('list', { name: 'Attendance sheet' })).toBeVisible();
    await expect(page.getByTestId('summary-unmarked')).toContainText('0');
    expect(problems).toEqual([]);
  });

  test('an upcoming event opens read-only from its detail page', async ({ page }) => {
    const problems = collectConsoleProblems(page);
    await signIn(page, OFFICER);
    await page.goto('/events/ev-ch1-meeting-next');
    await page.getByRole('link', { name: 'Attendance' }).click();
    await expect(
      page.getByText('Attendance can be recorded after the event starts.'),
    ).toBeVisible();
    await expect(page.getByRole('button', { name: /Save attendance/ })).toHaveCount(0);
    expect(problems).toEqual([]);
  });

  test('the advisor changes a status on a saved meeting', async ({ page }) => {
    const problems = collectConsoleProblems(page);
    await signIn(page, ADVISOR);
    await page.goto('/events/ev-ch1-past-meeting/attendance');
    const first = page
      .getByRole('list', { name: 'Attendance sheet' })
      .getByRole('listitem')
      .first();
    const group = first.getByRole('radiogroup');
    const unchecked = group.getByRole('radio', { checked: false }).first();
    await unchecked.click();
    await page.getByRole('button', { name: 'Save attendance (1 change)' }).click();
    await expect(page.getByText('Attendance saved for 1 person').first()).toBeVisible();
    expect(problems).toEqual([]);
  });

  for (const who of [TREASURER, PARENT]) {
    test(`${who.username} gets the permission-denied page`, async ({ page }) => {
      await signIn(page, who);
      await page.goto(PARENTS_EVENING);
      await expect(page.getByRole('heading', { level: 1, name: /have access/ })).toBeVisible();
      await expect(page.getByRole('radiogroup', { name: /Attendance:/ })).toHaveCount(0);
    });
  }

  test('works from the keyboard', async ({ page }) => {
    const problems = collectConsoleProblems(page);
    await signIn(page, OFFICER);
    await page.goto(PARENTS_EVENING);
    const first = page
      .getByRole('list', { name: 'Attendance sheet' })
      .getByRole('listitem')
      .first();
    const group = first.getByRole('radiogroup');
    await group.getByRole('radio', { name: 'Present' }).focus();
    // Radix selects on focus only while the arrow key is still down, so hold it for a moment.
    await page.keyboard.down('ArrowRight');
    await page.waitForTimeout(100);
    await page.keyboard.up('ArrowRight');
    await expect(group.getByRole('radio', { name: 'Absent' })).toBeFocused();
    await expect(group.getByRole('radio', { name: 'Absent' })).toBeChecked();
    await page.keyboard.press('Tab');
    await expect(group.getByRole('radio', { name: 'Absent' })).not.toBeFocused();
    const save = page.getByRole('button', { name: 'Save attendance (1 change)' });
    await save.focus();
    await page.keyboard.press('Enter');
    await expect(page.getByText('Attendance saved for 1 person').first()).toBeVisible();
    expect(problems).toEqual([]);
  });

  for (const width of [390, 320]) {
    test(`has no horizontal scroll at ${width}px and keeps a focused radio clear of the bar`, async ({
      page,
    }) => {
      const problems = collectConsoleProblems(page);
      await page.setViewportSize({ width, height: 700 });
      await signIn(page, OFFICER);
      await page.goto(PARENTS_EVENING);
      await expect(page.getByRole('list', { name: 'Attendance sheet' })).toBeVisible();
      await noHorizontalScroll(page);
      const radios = page.getByRole('radio', { name: 'Present' });
      await radios.last().focus();
      await page.getByRole('radio', { name: 'Absent' }).last().click();
      const bar = page.getByRole('group', { name: 'Attendance actions' });
      const radioBox = await page.getByRole('radio', { name: 'Absent' }).last().boundingBox();
      const barBox = await bar.boundingBox();
      expect(radioBox).not.toBeNull();
      expect(barBox).not.toBeNull();
      expect(radioBox!.y + radioBox!.height).toBeLessThanOrEqual(barBox!.y + 1);
      const navBox = await page.locator('[data-slot="mobile-bottom-nav"]').boundingBox();
      expect(navBox).not.toBeNull();
      expect(barBox!.y + barBox!.height).toBeLessThanOrEqual(navBox!.y + 1);
      await noHorizontalScroll(page);
      expect(problems).toEqual([]);
    });
  }
});

test('in Bulgarian at 360 px the sheet does not scroll sideways and a focused radio is not under the save bar', async ({
  page,
}) => {
  await page.setViewportSize({ width: 360, height: 780 });
  await signIn(page, ADVISOR);
  await page.goto('/more');
  await page.getByRole('radio', { name: /Български/ }).click();
  await page.goto(PARENTS_EVENING);
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
  await noHorizontalScroll(page);
  const bar = page.getByRole('group').last();
  const radio = page.getByRole('radio').nth(12);
  await radio.focus();
  const focus = await radio.evaluate((el) => el.getBoundingClientRect().bottom);
  const barTop = await bar.evaluate((el) => el.getBoundingClientRect().top);
  expect(focus).toBeLessThanOrEqual(barTop + 1);
});
