import { expect, test, type Page } from '@playwright/test';

/**
 * DeMolay around the world (M2g.6): the map and list of jurisdictions, the Europe coordinator
 * button, the parent's denial, keyboard use, Bulgarian, reflow at 390 and 320 px, and no request to
 * any other origin (Decision 15: the map is bundled). External links are checked, never followed.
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

/** Requests that leave the app's own origin. */
function collectForeignRequests(page: Page, origin: string): string[] {
  const foreign: string[] = [];
  page.on('request', (request) => {
    const url = request.url();
    if (/^(data|blob):/.test(url)) return;
    if (new URL(url).origin !== origin) foreign.push(url);
  });
  return foreign;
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

const MEMBER = ['member.demo', 'Demo!Member2026'] as const;
const PARENT = ['parent.demo', 'Demo!Parent2026'] as const;
const TITLE = 'DeMolay around the world';
const COUNTRIES = [
  'Bulgaria',
  'Romania',
  'Greece',
  'Serbia',
  'Albania',
  'Italy',
  'Germany',
  'France',
  'Czechia',
  'Portugal',
];

test('a member opens the page from the navigation and finds every jurisdiction', async ({
  page,
  baseURL,
}, testInfo) => {
  const problems = collectConsoleProblems(page);
  await signIn(page, ...MEMBER);
  const foreign = collectForeignRequests(page, new URL(baseURL ?? '').origin);

  if (testInfo.project.name === 'mobile') {
    await page.goto('/more');
    await page.getByRole('main').getByRole('link', { name: 'DeMolay worldwide' }).click();
  } else {
    await page
      .getByRole('navigation', { name: 'Main navigation' })
      .getByRole('link', { name: 'DeMolay worldwide' })
      .click();
  }
  await expect(page).toHaveURL(/\/abroad$/);
  await expect(page.getByRole('heading', { level: 1, name: TITLE })).toBeVisible();

  const map = page.getByRole('group', { name: 'Map of DeMolay jurisdictions in Europe' });
  await expect(map.getByRole('link')).toHaveCount(COUNTRIES.length);
  await expect(
    page.getByText('Simplified, illustrative map, not geodetically accurate.'),
  ).toBeVisible();

  const list = page.getByRole('region', { name: 'Jurisdictions in Europe' });
  for (const name of COUNTRIES) {
    const link = list.getByRole('link', {
      name: new RegExp(`^${name}\\s*\\(opens in a new tab\\)$`),
    });
    await expect(link).toHaveAttribute('target', '_blank');
    await expect(link).toHaveAttribute('rel', 'noopener noreferrer');
    await expect(map.getByRole('link', { name: new RegExp(`^${name}: `) })).toHaveAttribute(
      'target',
      '_blank',
    );
  }
  await expect(list.getByRole('link', { name: /^All jurisdictions/ })).toHaveAttribute(
    'href',
    'https://beademolay.org/find-a-jurisdiction/',
  );

  await expect(
    page.getByRole('link', { name: 'Contact the DeMolay Europe coordinator' }),
  ).toHaveAttribute('href', 'mailto:europe.coordinator@example.org');

  expect(foreign).toEqual([]);
  expect(problems).toEqual([]);
});

test('the map countries are reachable by keyboard and show a focus mark', async ({ page }) => {
  const problems = collectConsoleProblems(page);
  await signIn(page, ...MEMBER);
  await page.goto('/abroad');
  const map = page.getByRole('group', { name: 'Map of DeMolay jurisdictions in Europe' });
  const bulgaria = map.getByRole('link', { name: /^Bulgaria: / });
  await bulgaria.focus();
  await expect(bulgaria).toBeFocused();
  const width = await bulgaria
    .locator('path')
    .evaluate((path) => getComputedStyle(path).strokeWidth);
  expect(parseFloat(width)).toBeGreaterThan(2);
  // Tab moves on to the next country on the map.
  await page.keyboard.press('Tab');
  await expect(map.getByRole('link', { name: /^Romania: / })).toBeFocused();
  expect(problems).toEqual([]);
});

test('the contact button is hidden while the coordinator setting is empty', async ({ page }) => {
  await signIn(page, ...MEMBER);
  await page.evaluate(() => window.sessionStorage.setItem('mdb.mock.europeCoordinatorEmail', ''));
  await page.goto('/abroad');
  await expect(page.getByRole('heading', { level: 1, name: TITLE })).toBeVisible();
  await expect(page.getByRole('region', { name: 'Jurisdictions in Europe' })).toBeVisible();
  await expect(
    page.getByRole('link', { name: 'Contact the DeMolay Europe coordinator' }),
  ).toHaveCount(0);
});

test('a parent is denied and does not see the entry', async ({ page }, testInfo) => {
  const problems = collectConsoleProblems(page);
  await signIn(page, ...PARENT);
  await page.goto('/abroad');
  await expect(
    page.getByRole('heading', { level: 1, name: "You don't have access to this page" }),
  ).toBeVisible();
  if (testInfo.project.name === 'mobile') await page.goto('/more');
  const scope =
    testInfo.project.name === 'mobile'
      ? page.getByRole('main')
      : page.getByRole('navigation', { name: 'Main navigation' });
  await expect(scope.getByRole('link', { name: 'DeMolay worldwide' })).toHaveCount(0);
  expect(problems).toEqual([]);
});

test('reads in Bulgarian', async ({ page }) => {
  const problems = collectConsoleProblems(page);
  await signIn(page, ...MEMBER);
  await page.goto('/more');
  await page
    .getByRole('main')
    .getByRole('radio', { name: /Български/ })
    .click();
  await page.goto('/abroad');
  await expect(page.getByRole('heading', { level: 1, name: 'Дьо Моле по света' })).toBeVisible();
  await expect(
    page.getByRole('link', { name: 'Свържи се с координатора на Дьо Моле за Европа' }),
  ).toBeVisible();
  await expect(page.locator('span[lang="en"]', { hasText: 'Portugal' })).toBeVisible();
  expect(problems).toEqual([]);
});

for (const width of [390, 320]) {
  test(`reflows without horizontal scrolling at ${width} px`, async ({ page }) => {
    const problems = collectConsoleProblems(page);
    await page.setViewportSize({ width, height: 800 });
    await signIn(page, ...MEMBER);
    await page.goto('/abroad');
    await expect(page.getByRole('heading', { level: 1, name: TITLE })).toBeVisible();
    await expect(
      page.getByRole('link', { name: 'Contact the DeMolay Europe coordinator' }),
    ).toBeVisible();
    await expectNoHorizontalScroll(page);
    const box = await page
      .getByRole('link', { name: 'Contact the DeMolay Europe coordinator' })
      .boundingBox();
    expect(box?.height ?? 0).toBeGreaterThanOrEqual(44);
    expect((box?.x ?? 0) + (box?.width ?? 0)).toBeLessThanOrEqual(width);
    expect(problems).toEqual([]);
  });
}
