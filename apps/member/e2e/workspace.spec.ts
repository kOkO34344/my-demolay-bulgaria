import { expect, test, type Page } from '@playwright/test';

/**
 * M2b.7: the officer workspace. Every test starts from the seeded store (fresh browser context).
 */

const OFFICER = ['officer.demo', 'Demo!Officer2026'] as const;
const ADVISOR = ['advisor.demo', 'Demo!Advisor2026'] as const;
const NATIONAL = ['national.officer.demo', 'Demo!National2026'] as const;
const ADMIN = ['admin.demo', 'Demo!Admin2026'] as const;
const TREASURER = ['treasurer.demo', 'Demo!Treasurer2026'] as const;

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

async function openWorkspaceFromNav(page: Page, isMobile: boolean) {
  if (isMobile) {
    await page.goto('/more');
    await page.getByRole('main').getByRole('link', { name: 'Officer Workspace' }).click();
  } else {
    await page
      .getByRole('navigation', { name: 'Main navigation' })
      .getByRole('link', { name: 'Officer Workspace' })
      .click();
  }
  await expect(page).toHaveURL(/\/workspace$/);
  await expect(page.getByRole('heading', { level: 1, name: 'Officer Workspace' })).toBeVisible();
}

async function noHorizontalScroll(page: Page) {
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  expect(overflow).toBeLessThanOrEqual(0);
}

const card = (page: Page, name: string) => page.getByRole('region', { name });
/** The page is ready when the live region announces the total. */
const ready = (page: Page) =>
  expect(page.getByText(/\d+ things? needs? your attention/).first()).toBeAttached();

test('the Secretary records attendance from the card and the card empties', async ({
  page,
}, testInfo) => {
  const problems = collectConsoleProblems(page);
  await signIn(page, ...OFFICER);
  await openWorkspaceFromNav(page, testInfo.project.name === 'mobile');
  await ready(page);

  await expect(card(page, 'Awaiting my review')).toHaveCount(0);
  await expect(card(page, 'Draft events to publish')).toHaveCount(0);
  await expect(page.getByRole('link', { name: 'New event' })).toHaveCount(0);
  await expect(card(page, 'My posts').getByText('3 waiting')).toBeVisible();
  await expect(
    card(page, 'My posts').getByRole('link', {
      name: /Bowling night for members.*Returned for changes/,
    }),
  ).toBeVisible();

  const attendance = card(page, 'Attendance to record');
  await expect(attendance.getByText('1 waiting')).toBeVisible();
  await attendance.getByRole('link', { name: /Parents/ }).click();
  await expect(page).toHaveURL(/\/events\/ev-ch1-past-parents-evening\/attendance$/);
  await page.getByRole('button', { name: 'Mark everyone who replied going as present' }).click();
  await page.getByRole('button', { name: 'Mark everyone not yet marked as absent' }).click();
  await page.getByRole('button', { name: /^Save attendance \(\d+ changes\)$/ }).click();
  await expect(page.getByText(/Attendance saved for \d+ people/).first()).toBeVisible();

  await page.goBack();
  await expect(page).toHaveURL(/\/workspace$/);
  await expect(card(page, 'Attendance to record').getByText('Nothing waiting')).toBeVisible();
  // Only the page: the navigation has a "Parents" entry of its own.
  await expect(page.getByRole('main').getByRole('link', { name: /Parents/ })).toHaveCount(0);
  expect(problems).toEqual([]);
});

test('the Chairman publishes the draft bazaar from the card and opens a post to review', async ({
  page,
}) => {
  const problems = collectConsoleProblems(page);
  await signIn(page, ...ADVISOR);
  await page.goto('/workspace');
  await ready(page);

  const drafts = card(page, 'Draft events to publish');
  await expect(drafts.getByText('1 waiting')).toBeVisible();
  await drafts.getByRole('link', { name: /Christmas charity bazaar/ }).click();
  await expect(page).toHaveURL(/\/events\/ev-ch1-draft-bazaar\/edit$/);
  const actions = page.getByRole('group', { name: 'Actions' });
  await expect(actions).toBeVisible();
  await page.getByRole('tab', { name: /^Bulgarian/ }).click();
  await page.getByRole('textbox', { name: /^Title/ }).fill('Коледен базар');
  await page.getByRole('textbox', { name: /^Summary/ }).fill('Благотворителен базар.');
  await page.getByRole('textbox', { name: /^Description/ }).fill('Търсим доброволци.');
  await page.getByRole('textbox', { name: /^Place name/ }).fill('Читалище');
  await page.getByRole('tab', { name: /^English/ }).click();
  const place = page.getByRole('textbox', { name: /^Place name/ });
  if ((await place.inputValue()) === '') await place.fill('Community hall');
  await actions.getByRole('button', { name: 'Publish' }).click();
  await page
    .getByRole('alertdialog', { name: 'Publish this event?' })
    .getByRole('button', { name: 'Publish' })
    .click();
  await expect(page).toHaveURL(/\/events\/ev-ch1-draft-bazaar$/);

  await page.goto('/workspace');
  await ready(page);
  await expect(card(page, 'Draft events to publish').getByText('Nothing waiting')).toBeVisible();

  const review = card(page, 'Awaiting my review');
  await expect(review.getByText('3 waiting')).toBeVisible();
  await review.getByRole('link').first().click();
  await expect(page).toHaveURL(/\/content\/ann-[^/]+\/edit$/);
  await expect(page.locator('h1').first()).toBeVisible();
  expect(problems).toEqual([]);
});

test('the administrator follows the helpdesk and new-account cards; the count matches the review tab', async ({
  page,
}) => {
  const problems = collectConsoleProblems(page);
  await signIn(page, ...ADMIN);
  await page.goto('/workspace');
  await ready(page);

  const accounts = card(page, 'New accounts to verify');
  await expect(accounts.getByText('2 waiting')).toBeVisible();
  const helpdesk = card(page, 'Helpdesk');
  await expect(helpdesk.getByText('2 open tickets')).toBeVisible();

  const reviewBadge = await card(page, 'Awaiting my review')
    .getByText(/^\d+ waiting$/)
    .textContent();
  await page.goto('/content?tab=review');
  const tab = page.getByRole('radio', { name: /To review/ });
  await expect(tab).toContainText(String(Number(reviewBadge?.replace(/\D/g, ''))));

  await page.goto('/workspace');
  await ready(page);
  await card(page, 'Helpdesk').getByRole('link', { name: 'Open the queue' }).click();
  await expect(page).toHaveURL(/\/helpdesk\/queue$/);
  await expect(page.getByRole('heading', { level: 1, name: 'Helpdesk queue' })).toBeVisible();

  await page.goto('/workspace');
  await ready(page);
  await card(page, 'New accounts to verify').getByRole('link', { name: 'See all 2' }).click();
  await expect(page).toHaveURL(/\/verification$/);
  await expect(page.locator('h1').first()).toBeVisible();
  expect(problems).toEqual([]);
});

test('the national officer sees the helpdesk card', async ({ page }) => {
  const problems = collectConsoleProblems(page);
  await signIn(page, ...NATIONAL);
  await page.goto('/workspace');
  await ready(page);
  await expect(card(page, 'Helpdesk').getByText('2 open tickets')).toBeVisible();
  await expect(card(page, 'Documents needing review')).toBeVisible();
  expect(problems).toEqual([]);
});

test('the treasurer gets the permission-denied page and no nav item', async ({
  page,
}, testInfo) => {
  const problems = collectConsoleProblems(page);
  await signIn(page, ...TREASURER);
  await page.goto('/workspace');
  await expect(
    page.getByRole('heading', { level: 1, name: "You don't have access to this page" }),
  ).toBeVisible();
  if (testInfo.project.name === 'mobile') {
    await page.goto('/more');
    await expect(
      page.getByRole('main').getByRole('link', { name: 'Officer Workspace' }),
    ).toHaveCount(0);
  } else {
    await expect(page.getByRole('link', { name: 'Officer Workspace' })).toHaveCount(0);
  }
  expect(problems).toEqual([]);
});

test('Bulgarian, no horizontal scroll at 390 and 320 px', async ({ page }) => {
  const problems = collectConsoleProblems(page);
  await signIn(page, ...ADMIN);
  await page.goto('/more');
  await page.getByRole('radio', { name: /Български/ }).click();
  await page.goto('/workspace');
  await expect(page.getByRole('heading', { level: 1, name: 'Работен панел' })).toBeVisible();
  await expect(card(page, 'Чакат моя преглед')).toBeVisible();
  for (const width of [390, 320]) {
    await page.setViewportSize({ width, height: 800 });
    await noHorizontalScroll(page);
  }
  expect(problems).toEqual([]);
});

test('the tab order is the quick actions, then the cards in order, items before the footer', async ({
  page,
}) => {
  const problems = collectConsoleProblems(page);
  await signIn(page, ...ADMIN);
  await page.goto('/workspace');
  await ready(page);

  // DOM order of every link in the page body, grouped by the quick-action bar or a card.
  const groups = await page.getByRole('main').evaluate((main) => {
    const result: Array<{ group: string; href: string; footer: boolean }> = [];
    for (const link of main.querySelectorAll('a[href]')) {
      const region = link.closest('section[aria-labelledby]');
      const group = region
        ? (region.querySelector('h2')?.textContent ?? '')
        : link.closest('nav')
          ? 'quick'
          : 'other';
      const footer = region ? !region.querySelector('ul')?.contains(link) : false;
      result.push({ group, href: link.getAttribute('href') ?? '', footer });
    }
    return result;
  });
  const order = [...new Set(groups.map((entry) => entry.group))];
  expect(order[0]).toBe('quick');
  const cards = order.slice(1);
  expect(cards.slice(0, 7)).toEqual([
    'Awaiting my review',
    'Attendance to record',
    'Draft events to publish',
    'New accounts to verify',
    'Documents needing review',
    'Invitations pending',
    'Helpdesk',
  ]);
  const quick = groups.filter((entry) => entry.group === 'quick').map((entry) => entry.href);
  expect(quick).toEqual([
    '/content/new',
    '/events/new',
    '/resources',
    '/invitations',
    '/members',
    '/helpdesk/queue',
  ]);
  for (const name of cards.slice(0, 7)) {
    const inCard = groups.filter((entry) => entry.group === name);
    const footerAt = inCard.findIndex((entry) => entry.footer);
    if (footerAt !== -1) expect(footerAt).toBe(inCard.length - 1);
  }

  // Tab follows the same order from the heading to the last link, with nothing in between.
  await page.locator('h1').first().focus();
  for (const entry of groups) {
    await page.keyboard.press('Tab');
    await expect(page.locator(':focus')).toHaveAttribute('href', entry.href);
  }
  await expect(page.getByRole('dialog')).toHaveCount(0);
  expect(problems).toEqual([]);
});
