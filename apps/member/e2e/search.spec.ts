import { expect, test, type Page } from '@playwright/test';

/**
 * Global search: the header field (desktop) and the More page form (phones) lead to /search, which
 * groups news, events, documents and people; the query lives in the URL.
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

/**
 * The header's search field. The News page has its own "Search news" filter box, so a page-wide
 * name match finds two fields once the feed has rendered; scope to the header's search landmark.
 */
function headerSearchbox(page: Page) {
  return page.getByRole('search', { name: 'Site search' }).getByRole('searchbox');
}

async function noHorizontalScroll(page: Page) {
  const fits = () =>
    page.evaluate(
      () => document.documentElement.scrollWidth <= document.documentElement.clientWidth,
    );
  expect(await fits()).toBe(true);
}

const MEMBER = ['member.demo', 'Demo!Member2026'] as const;

test('member: header search finds grouped results, opens one, and the query survives a reload', async ({
  page,
  isMobile,
}) => {
  test.skip(isMobile, 'the header is a tablet and desktop surface');
  const problems = collectConsoleProblems(page);
  await signIn(page, ...MEMBER);

  const form = page.getByRole('search', { name: 'Site search' });
  await form.getByRole('searchbox').fill('welcome');
  await form.getByRole('searchbox').press('Enter');
  await expect(page).toHaveURL(/\/search\?q=welcome$/);
  await expect(page.getByRole('heading', { level: 1, name: 'Search' })).toBeVisible();
  await expect(page.getByRole('heading', { level: 2, name: /^News \(\d+\)$/ })).toBeVisible();
  await expect(page.getByRole('heading', { level: 2, name: /^Documents \(\d+\)$/ })).toBeVisible();
  await expect(page.getByRole('status').filter({ hasText: /results? (in|across)/ })).toHaveCount(1);

  await page.reload();
  await expect(page.getByRole('searchbox', { name: /Search news/ })).toHaveValue('welcome');
  await expect(page.getByRole('heading', { level: 2, name: /^News \(\d+\)$/ })).toBeVisible();

  await page.getByRole('link', { name: 'Installation of officers: save the date' }).click();
  await expect(page).toHaveURL(/\/news\/ann-ch1-installation$/);
  expect(problems).toEqual([]);
});

test('mobile: the More page search shows results and "See all" opens the owning screen', async ({
  page,
  isMobile,
}) => {
  test.skip(!isMobile, 'phone entry point');
  const problems = collectConsoleProblems(page);
  await signIn(page, ...MEMBER);
  await page.goto('/more');

  await expect(page.getByRole('heading', { level: 2, name: 'Account' })).toBeVisible();
  const form = page.getByRole('search', { name: 'Search from the menu' });
  await form.getByRole('searchbox').fill('welcome');
  await form.getByRole('button', { name: 'Search' }).click();
  await expect(page).toHaveURL(/\/search\?q=welcome$/);
  await noHorizontalScroll(page);

  await page.getByRole('link', { name: /See all \d+ results? in News/ }).click();
  await expect(page).toHaveURL(/\/news\?.*q=welcome/);
  expect(problems).toEqual([]);
});

test('parent: no People group; officer: People come from the roster and open the drawer', async ({
  page,
}) => {
  const problems = collectConsoleProblems(page);
  await signIn(page, 'parent.demo', 'Demo!Parent2026');
  await page.goto('/search?q=welcome');
  await expect(page.getByRole('heading', { level: 2, name: /^News \(/ })).toBeVisible();
  await expect(page.getByRole('heading', { level: 2, name: /^People/ })).toHaveCount(0);

  await page.goto('/more');
  await page.getByRole('main').getByRole('button', { name: 'Sign out' }).click();
  await expect(page).toHaveURL(/\/login$/);

  await signIn(page, 'officer.demo', 'Demo!Officer2026');
  await page.goto('/search?q=iliev');
  await expect(page.getByRole('heading', { level: 2, name: /^People \(1\)$/ })).toBeVisible();
  await page.getByRole('link', { name: 'Daniel Iliev' }).click();
  await expect(page).toHaveURL(/\/members\?member=u-s01$/);
  expect(problems).toEqual([]);
});

test('Bulgarian: a Cyrillic query finds the document and survives a language switch', async ({
  page,
  isMobile,
}) => {
  const problems = collectConsoleProblems(page);
  await signIn(page, ...MEMBER);
  await page.goto(`/search?q=${encodeURIComponent('принцип')}`);
  await expect(page.getByRole('heading', { level: 2, name: /^Documents \(\d+\)$/ })).toBeVisible();

  const bulgarian = page.getByRole('radio', { name: /Български/ }).first();
  if (!(await bulgarian.isVisible())) await page.goto('/more');
  await bulgarian.click();
  if (!page.url().includes('/search')) await page.goBack();
  await expect(page.getByRole('heading', { level: 1, name: 'Търсене' })).toBeVisible();
  await expect(page).toHaveURL(/q=%D0%BF%D1%80%D0%B8%D0%BD%D1%86%D0%B8%D0%BF/);
  await expect(page.getByRole('heading', { level: 2, name: /^Документи \(\d+\)$/ })).toBeVisible();
  void isMobile;
  expect(problems).toEqual([]);
});

test('keyboard: the header field is reachable by Tab, Enter submits, result links are focusable', async ({
  page,
  isMobile,
}) => {
  test.skip(isMobile, 'keyboard path of the header');
  const problems = collectConsoleProblems(page);
  await signIn(page, ...MEMBER);
  const field = headerSearchbox(page);
  // After sign-in the app moves focus to the page heading once the (lazy) home page has rendered.
  // That jump would land in the middle of a Tab sequence already under way and skip the header, so
  // wait for it, then start the sequence at the top of the page: the skip link is the first stop.
  await expect(page.getByRole('heading', { level: 1 })).toBeFocused();
  await page.getByRole('link', { name: 'Skip to main content' }).focus();
  for (let i = 0; i < 40; i += 1) {
    await page.keyboard.press('Tab');
    if (await field.evaluate((el) => el === document.activeElement)) break;
  }
  await expect(field).toBeFocused();
  await page.keyboard.type('welcome');
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL(/\/search\?q=welcome$/);
  // Route focus moves to the new page heading asynchronously; focusing the link first would lose.
  await expect(page.getByRole('heading', { level: 1, name: 'Search' })).toBeFocused();
  const link = page.getByRole('link', { name: 'Installation of officers: save the date' });
  await link.focus();
  await expect(link).toBeFocused();
  expect(problems).toEqual([]);
});

test('layout: no horizontal scroll at 390, 320 and 768 px, and the header split at 768 and 1280', async ({
  page,
  isMobile,
}) => {
  test.skip(isMobile, 'sets its own viewports');
  const problems = collectConsoleProblems(page);
  await signIn(page, ...MEMBER);
  await page.goto('/news');

  await page.setViewportSize({ width: 768, height: 900 });
  const open = page.getByRole('button', { name: 'Open search' });
  await expect(open).toBeVisible();
  await expect(headerSearchbox(page)).toHaveCount(0);
  await open.click();
  await expect(headerSearchbox(page)).toBeFocused();
  await noHorizontalScroll(page);
  await page.keyboard.press('Escape');
  await expect(open).toBeFocused();

  await page.setViewportSize({ width: 1280, height: 900 });
  await expect(headerSearchbox(page)).toBeVisible();
  await expect(page.getByRole('button', { name: 'Open search' })).toHaveCount(0);
  await noHorizontalScroll(page);

  for (const width of [390, 320, 768]) {
    await page.setViewportSize({ width, height: 844 });
    await page.goto('/search?q=welcome');
    await expect(page.getByRole('heading', { level: 2, name: /^News \(/ })).toBeVisible();
    await noHorizontalScroll(page);
  }
  expect(problems).toEqual([]);
});

test('Latin letters find a Cyrillic event, a typo gets a suggestion, and a section opens', async ({
  page,
  isMobile,
}) => {
  test.skip(isMobile, 'one pass on the desktop project is enough');
  const problems = collectConsoleProblems(page);
  await signIn(page, ...MEMBER);

  // A Latin query finds the event whose title is only in Cyrillic letters in the Bulgarian text.
  await page.goto('/search?q=rabotna%20sreshta');
  await expect(page.getByRole('heading', { level: 2, name: /^Events \(\d+\)$/ })).toBeVisible();
  await expect(
    page.getByRole('link', { name: 'Working meeting: public speaking' }).first(),
  ).toBeVisible();

  // A typo of a section name offers the right section as a suggestion.
  await page.goto('/search?q=evnets');
  await expect(page.getByText('Did you mean')).toBeVisible();
  await page.getByRole('button', { name: 'Events' }).click();
  await expect(page.getByRole('searchbox', { name: /Search news/ })).toHaveValue('Events');

  // A section is found by its Bulgarian name in Latin letters and opened.
  await page.goto('/search?q=sabitiya');
  await expect(page.getByRole('heading', { level: 2, name: /^Sections \(\d+\)$/ })).toBeVisible();
  await page
    .getByRole('heading', { level: 2, name: /^Sections/ })
    .locator('xpath=ancestor::section')
    .getByRole('link', { name: 'Events' })
    .click();
  await expect(page).toHaveURL(/\/events$/);
  expect(problems).toEqual([]);
});
