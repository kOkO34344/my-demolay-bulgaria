import { expect, test, type Page } from '@playwright/test';

/**
 * The seven obligatory days (M2b.5): the panel on the events list with the home chapter's
 * progress, the dialog, "Plan this day" with the editor prefill, the chapters overview for national
 * staff, Bulgarian names, phones and the keyboard. The seed dates move with the real clock, so
 * these checks assert structure, not which state a day is in.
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

const MEMBER = ['member.demo', 'Demo!Member2026'] as const;
const ADVISOR = ['advisor.demo', 'Demo!Advisor2026'] as const;
const NATIONAL = ['national.officer.demo', 'Demo!National2026'] as const;

const NAMES_EN = [
  'Frank S. Land Memorial Day',
  'Day of Comfort',
  "Patriots' Day",
  'Devotional Day',
  'Educational Day',
  "Parents' Day",
  'My Government Day',
];

async function openEvents(page: Page, heading = /^The seven obligatory days$/) {
  await page.goto('/events');
  const toggle = page.getByRole('button', { name: heading });
  await expect(toggle).toBeVisible();
  if ((await toggle.getAttribute('aria-expanded')) === 'false') await toggle.click();
  await expect(toggle).toHaveAttribute('aria-expanded', 'true');
}

async function expectNoHorizontalScroll(page: Page) {
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  expect(overflow).toBeLessThanOrEqual(0);
}

test('a member sees the seven days with one progress text each and reads one', async ({ page }) => {
  const problems = collectConsoleProblems(page);
  await signIn(page, ...MEMBER);
  await openEvents(page);

  const list = page.getByRole('list', { name: 'The seven obligatory days, in order' });
  const cards = list.getByRole('listitem');
  await expect(cards).toHaveCount(7);
  for (let i = 0; i < 7; i++) {
    await expect(cards.nth(i).getByRole('button', { name: NAMES_EN[i]! })).toBeVisible();
    await expect(cards.nth(i).getByText(/^(Held on|Planned for|Not planned yet)/)).toHaveCount(1);
  }

  const opener = page.getByRole('button', { name: 'Devotional Day' });
  await opener.click();
  const dialog = page.getByRole('dialog', { name: 'Devotional Day' });
  await expect(dialog.getByText('How the day is marked')).toBeVisible();
  await expect(dialog.getByRole('link', { name: 'Plan this day' })).toHaveCount(0);
  await page.keyboard.press('Escape');
  await expect(dialog).toBeHidden();
  await expect(opener).toBeFocused();
  expect(problems).toEqual([]);
});

test('an advisor plans Educational Day and saves the prefilled draft', async ({ page }) => {
  const problems = collectConsoleProblems(page);
  await signIn(page, ...ADVISOR);
  await openEvents(page);
  await page.getByRole('button', { name: 'Educational Day' }).click();
  await page
    .getByRole('dialog', { name: 'Educational Day' })
    .getByRole('link', { name: 'Plan this day' })
    .click();

  await expect(page).toHaveURL(/\/events\/new\?day=educational$/);
  await expect(page.getByRole('combobox', { name: /^Category/ })).toHaveText(/Education/);
  await expect(page.getByRole('combobox', { name: /obligatory days/ })).toHaveText(
    /Educational Day/,
  );
  await expect(page.getByRole('textbox', { name: /^Title/ })).toHaveValue('Educational Day');
  await page.getByRole('tab', { name: /^Bulgarian/ }).click();
  await expect(page.getByRole('textbox', { name: /^Title/ })).toHaveValue('Ден на образованието');

  await page.getByRole('tab', { name: /^English/ }).click();
  await page.getByLabel('Start date').fill('2027-03-10');
  await page.getByLabel('Start time').fill('18:00');
  await page
    .getByRole('group', { name: 'Actions' })
    .getByRole('button', { name: 'Save draft' })
    .click();
  await expect(page.getByText('Draft saved.').first()).toBeVisible();

  await page.goto('/events?tab=drafts');
  await expect(page.getByRole('link', { name: 'Educational Day' })).toBeVisible();
  expect(problems).toEqual([]);
});

test('national staff see the chapters overview, a chapter advisor does not', async ({
  page,
  isMobile,
}) => {
  const problems = collectConsoleProblems(page);
  await signIn(page, ...ADVISOR);
  await openEvents(page);
  await expect(page.getByRole('heading', { name: /^Chapters overview/ })).toHaveCount(0);

  await page.evaluate(() => {
    sessionStorage.clear();
    localStorage.clear();
    // Keep the role tips closed, as playwright.config.ts does for every spec but tours.spec.ts.
    localStorage.setItem('dm.demo.tours', 'off');
  });
  await signIn(page, ...NATIONAL);
  await openEvents(page);
  await expect(page.getByRole('heading', { name: /^Chapters overview, \d{4}$/ })).toBeVisible();
  if (isMobile) {
    const cards = page.getByRole('heading', { level: 4 });
    await expect(cards).toHaveCount(6);
  } else {
    const table = page.getByRole('table', { name: /every chapter/ });
    await expect(table.getByRole('rowheader')).toHaveCount(6);
    await expect(table.getByRole('rowheader').last()).toHaveText('National events');
    await expect(table.getByRole('columnheader')).toHaveCount(8);
  }
  expect(problems).toEqual([]);
});

test('phones: the panel starts collapsed, the overview is cards and nothing scrolls sideways', async ({
  page,
  isMobile,
}) => {
  test.skip(!isMobile, 'phone layout');
  const problems = collectConsoleProblems(page);
  await signIn(page, ...NATIONAL);
  await page.goto('/events');
  const toggle = page.getByRole('button', { name: /^The seven obligatory days$/ });
  await expect(toggle).toHaveAttribute('aria-expanded', 'false');
  await toggle.click();
  await expect(toggle).toHaveAttribute('aria-expanded', 'true');
  await expect(page.getByRole('table')).toHaveCount(0);
  for (const width of [390, 320]) {
    await page.setViewportSize({ width, height: 800 });
    await expectNoHorizontalScroll(page);
  }
  expect(problems).toEqual([]);
});

test('Bulgarian shows the seven Bulgarian names', async ({ page }) => {
  const problems = collectConsoleProblems(page);
  await signIn(page, ...MEMBER);
  await page.goto('/events');
  const bulgarian = page.getByRole('radio', { name: /Български/ }).first();
  if (!(await bulgarian.isVisible())) {
    await page.goto('/more');
    await page
      .getByRole('radio', { name: /Български/ })
      .first()
      .click();
    await page.goto('/events');
  } else {
    await bulgarian.click();
  }
  await openEvents(page, /^Седемте задължителни дни$/);
  for (const name of [
    'Ден в памет на Франк С. Ленд',
    'Ден на комфорта',
    'Ден на патриотите',
    'Ден на предаността',
    'Ден на образованието',
    'Ден на родителите',
    'Ден на моето правителство',
  ]) {
    await expect(page.getByRole('button', { name })).toBeVisible();
  }
  expect(problems).toEqual([]);
});

test('keyboard: Enter opens the dialog, Tab stays inside, Escape returns focus', async ({
  page,
  isMobile,
}) => {
  test.skip(isMobile, 'keyboard path');
  const problems = collectConsoleProblems(page);
  await signIn(page, ...ADVISOR);
  await openEvents(page);
  const opener = page.getByRole('button', { name: "Parents' Day" });
  await opener.focus();
  await page.keyboard.press('Enter');
  const dialog = page.getByRole('dialog', { name: "Parents' Day" });
  await expect(dialog).toBeVisible();
  for (let i = 0; i < 6; i++) {
    await page.keyboard.press('Tab');
    expect(await dialog.evaluate((el) => el.contains(document.activeElement))).toBe(true);
  }
  await page.keyboard.press('Escape');
  await expect(dialog).toBeHidden();
  await expect(opener).toBeFocused();
  expect(problems).toEqual([]);
});
