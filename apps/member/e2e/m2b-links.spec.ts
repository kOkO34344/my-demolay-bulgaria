import { expect, test, type Page } from '@playwright/test';

/**
 * M2b cross-screen links (orchestrator spec, written by M2b.7 because it sees every route of the
 * milestone): the attendance and helpdesk notification links, every new route for the personas
 * that may and may not open it, and every navigation link.
 */

const PERSONAS = [
  { username: 'member.demo', password: 'Demo!Member2026' },
  { username: 'parent.demo', password: 'Demo!Parent2026' },
  { username: 'officer.demo', password: 'Demo!Officer2026' },
  { username: 'advisor.demo', password: 'Demo!Advisor2026' },
  { username: 'treasurer.demo', password: 'Demo!Treasurer2026' },
  { username: 'national.officer.demo', password: 'Demo!National2026' },
  { username: 'admin.demo', password: 'Demo!Admin2026' },
] as const;
type Username = (typeof PERSONAS)[number]['username'];

const passwordOf = (username: string) =>
  PERSONAS.find((persona) => persona.username === username)?.password ?? '';

function collectConsoleProblems(page: Page): string[] {
  const problems: string[] = [];
  page.on('console', (message) => {
    if (message.type() === 'error' || message.type() === 'warning')
      problems.push(`${message.type()}: ${message.text()}`);
  });
  page.on('pageerror', (error) => problems.push(`pageerror: ${error.message}`));
  return problems;
}

async function signIn(page: Page, username: string, password = passwordOf(username)) {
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

/**
 * One link per kind: the first path segment(s), the query keys and the hash, never the ids. A third
 * path segment `attendance` is its own kind, so the sheet link does not collide with the event
 * detail link.
 */
function kindOf(href: string): string {
  const url = new URL(href, 'http://app.invalid');
  const segments = url.pathname.split('/').filter(Boolean);
  const base =
    segments[0] === 'admin'
      ? segments.slice(0, 2)
      : segments[0] === 'events' && segments[2] === 'attendance'
        ? ['events', 'attendance']
        : segments.slice(0, 1);
  const keys = [...url.searchParams.keys()].sort().join(',');
  return `/${base.join('/')}${keys ? `?${keys}` : ''}${url.hash}`;
}

async function notificationLinks(page: Page): Promise<Map<string, string>> {
  await page.goto('/notifications');
  await expect(page.getByRole('heading', { level: 1, name: 'Notifications' })).toBeVisible();
  const list = page.getByRole('list', { name: 'Your notifications' });
  const hrefs = await list
    .getByRole('link')
    .evaluateAll((links) => links.map((link) => link.getAttribute('href') ?? ''));
  const byKind = new Map<string, string>();
  for (const href of hrefs.filter(Boolean))
    if (!byKind.has(kindOf(href))) byKind.set(kindOf(href), href);
  return byKind;
}

/** Section links that redirect to the first section the persona may open. */
const REDIRECTS: Record<string, Record<string, string>> = {
  '/admin': {
    'admin.demo': '/admin/members',
    'advisor.demo': '/admin/roles',
    'national.officer.demo': '/admin/roles',
  },
};

async function expectLanded(page: Page, href: string, username?: string) {
  const target = new URL(REDIRECTS[href]?.[username ?? ''] ?? href, 'http://app.invalid');
  await expect
    .poll(() => {
      const now = new URL(page.url());
      return `${now.pathname}${now.search}${now.hash}`;
    })
    .toBe(`${target.pathname}${target.search}${target.hash}`);
  await expect(page.locator('h1').first()).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Page not found' })).toHaveCount(0);
}

const DENIED = "You don't have access to this page";

for (const username of ['officer.demo', 'advisor.demo'] as const) {
  test(`${username}: the attendance notification opens the sheet of the parents' evening`, async ({
    page,
  }) => {
    const problems = collectConsoleProblems(page);
    await signIn(page, username);
    const links = await notificationLinks(page);
    const sheet = '/events/ev-ch1-past-parents-evening/attendance';
    expect(links.get('/events/attendance')).toBe(sheet);

    await page
      .getByRole('list', { name: 'Your notifications' })
      .locator(`a[href="${sheet}"]`)
      .first()
      .click();
    await expectLanded(page, sheet);
    await expect(page.getByRole('list', { name: 'Attendance sheet' })).toBeVisible();
    expect(problems).toEqual([]);
  });
}

test('a new ticket reaches the helpdesk and the answer reaches the member, both by link', async ({
  page,
}) => {
  const problems = collectConsoleProblems(page);
  await signIn(page, 'member.demo');
  await page.goto('/helpdesk');
  await page.getByRole('button', { name: 'New ticket' }).click();
  const dialog = page.getByRole('dialog', { name: 'New ticket' });
  await dialog.getByRole('combobox', { name: /What is it about/ }).click();
  await page.getByRole('option', { name: 'My account or sign-in' }).click();
  await dialog.getByRole('textbox', { name: /Subject/ }).fill('Link check ticket');
  await dialog.getByRole('textbox', { name: /Message/ }).fill('Does the link open the drawer?');
  await dialog.getByRole('button', { name: 'Send ticket' }).click();
  await expect(page.getByRole('dialog', { name: 'Link check ticket' })).toBeVisible();
  await signOut(page);

  await signIn(page, 'admin.demo');
  await page.goto('/notifications');
  const link = page
    .getByRole('list', { name: 'Your notifications' })
    .getByRole('link', { name: /A new helpdesk ticket is waiting/ })
    .first();
  const href = (await link.getAttribute('href')) ?? '';
  expect(href).toMatch(/^\/helpdesk\/queue\?ticket=[^&]+$/);
  await link.click();
  await expect(page).toHaveURL(new RegExp(`${href.replace('?', '\\?')}$`));
  const staff = page.getByRole('dialog', { name: 'Link check ticket' });
  await expect(staff).toBeVisible();
  await staff.getByRole('textbox', { name: 'Reply as the helpdesk' }).fill('Yes, it does.');
  await staff.getByRole('button', { name: 'Send reply' }).click();
  await expect(page.getByText('Your reply was sent.')).toBeVisible();
  await signOut(page);

  await signIn(page, 'member.demo');
  await page.goto('/notifications');
  const reply = page
    .getByRole('list', { name: 'Your notifications' })
    .getByRole('link', { name: /Your helpdesk ticket has an answer/ })
    .first();
  const replyHref = (await reply.getAttribute('href')) ?? '';
  expect(replyHref).toMatch(/^\/helpdesk\?ticket=[^&]+$/);
  await reply.click();
  await expect(page).toHaveURL(new RegExp(`${replyHref.replace('?', '\\?')}$`));
  await expect(page.getByRole('dialog', { name: 'Link check ticket' })).toBeVisible();
  expect(problems).toEqual([]);
});

const EVENT_DRAFT = '/events/ev-ch1-draft-bazaar/edit';
const SHEET = '/events/ev-ch1-past-parents-evening/attendance';
const EVERYONE: readonly Username[] = PERSONAS.map((persona) => persona.username);
const MANAGERS: readonly Username[] = ['advisor.demo', 'national.officer.demo', 'admin.demo'];
const OFFICERS: readonly Username[] = ['officer.demo', ...MANAGERS];

/** Route, and who may open it. Everyone else gets the permission-denied page. */
const ROUTES: Array<{ path: string; allowed: readonly Username[] }> = [
  { path: '/events/new', allowed: MANAGERS },
  { path: EVENT_DRAFT, allowed: MANAGERS },
  { path: SHEET, allowed: OFFICERS },
  { path: '/workspace', allowed: OFFICERS },
  { path: '/helpdesk', allowed: EVERYONE },
  { path: '/helpdesk/queue', allowed: ['national.officer.demo', 'admin.demo'] },
  { path: '/search?q=welcome', allowed: EVERYONE },
  // Open feed (M2i.6): every member type writes own-chapter posts, so the drafts page opens for all;
  // a writer who reviews nothing lands on "mine" instead of the queue.
  { path: '/content?tab=review', allowed: EVERYONE },
  { path: '/content?tab=mine', allowed: EVERYONE },
];

for (const persona of PERSONAS) {
  test(`${persona.username}: every new route lands on a screen or on the permission-denied page`, async ({
    page,
  }) => {
    const problems = collectConsoleProblems(page);
    await signIn(page, persona.username);
    for (const route of ROUTES) {
      await page.goto(route.path);
      await expect(page.locator('h1').first()).toBeVisible();
      await expect(page.getByRole('heading', { name: 'Page not found' })).toHaveCount(0);
      const denied = page.getByRole('heading', { level: 1, name: DENIED });
      if (route.allowed.includes(persona.username)) await expect(denied).toHaveCount(0);
      else await expect(denied).toBeVisible();
    }
    expect(problems).toEqual([]);
  });

  test(`${persona.username}: every navigation link lands`, async ({ page }, testInfo) => {
    const problems = collectConsoleProblems(page);
    await signIn(page, persona.username);

    let scope = page.getByRole('navigation', { name: 'Main navigation' });
    if (testInfo.project.name === 'mobile') {
      await page.goto('/more');
      scope = page.getByRole('main');
    }
    await expect(scope.getByRole('link').first()).toBeVisible();
    const hrefs = await scope
      .getByRole('link')
      .evaluateAll((links) => links.map((link) => link.getAttribute('href') ?? ''));
    const unique = [...new Set(hrefs.filter((href) => href.startsWith('/')))];
    expect(unique.length).toBeGreaterThan(2);

    for (const href of unique) {
      await page.goto(testInfo.project.name === 'mobile' ? '/more' : '/');
      const link = scope.locator(`a[href="${href}"]`).first();
      await link.click();
      await expectLanded(page, href, persona.username);
    }
    expect(problems).toEqual([]);
  });
}

test('on the helpdesk queue exactly one sidebar item is current', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name === 'mobile', 'The sidebar is not shown on phones.');
  const problems = collectConsoleProblems(page);
  await signIn(page, 'admin.demo');
  await page.goto('/helpdesk/queue');
  await expect(page.getByRole('heading', { level: 1, name: 'Helpdesk queue' })).toBeVisible();
  const sidebar = page.getByRole('navigation', { name: 'Main navigation' });
  await expect(sidebar.locator('[aria-current="page"]')).toHaveCount(1);
  await expect(sidebar.getByRole('link', { name: 'Helpdesk queue' })).toHaveAttribute(
    'aria-current',
    'page',
  );
  expect(problems).toEqual([]);
});
