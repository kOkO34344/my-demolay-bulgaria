import { expect, test, type Page } from '@playwright/test';

/**
 * M2a cross-screen links (orchestrator spec): for every demo persona, open one seeded notification
 * link of each kind and check that it lands on a real screen. Before M2a, /notifications, /profile,
 * /profile#security, /resources?q=, /members?member= and /chapter were dead links or placeholders.
 * Admin links still land on placeholders (advisor.demo and national.officer.demo open /admin/roles) until M2c; they must at least render without errors.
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

const NO_NOTIFICATIONS = new Set<string>(['parent.demo', 'treasurer.demo']);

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

/** One link per kind: the first path segment(s), the query keys and the hash, never the ids. */
function kindOf(href: string): string {
  const url = new URL(href, 'http://app.invalid');
  const segments = url.pathname.split('/').filter(Boolean);
  const base = segments[0] === 'admin' ? segments.slice(0, 2) : segments.slice(0, 1);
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

async function expectLanded(page: Page, href: string) {
  const target = new URL(href, 'http://app.invalid');
  await expect
    .poll(() => {
      const now = new URL(page.url());
      return `${now.pathname}${now.search}${now.hash}`;
    })
    .toBe(`${target.pathname}${target.search}${target.hash}`);
  // A DOM query, not a role query: an open drawer (members?member=) hides the page from the
  // accessibility tree, but its h1 is still rendered.
  await expect(page.locator('h1').first()).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Page not found' })).toHaveCount(0);

  if (target.hash) await expect(page.locator(target.hash)).toBeInViewport();
  if (target.pathname === '/members' && target.searchParams.has('member'))
    await expect(page.getByRole('dialog')).toBeVisible();
  const q = target.pathname === '/resources' ? target.searchParams.get('q') : null;
  if (q) await expect(page.getByText(q).first()).toBeVisible();
}

for (const persona of PERSONAS) {
  test(`${persona.username}: every kind of notification link lands on a real screen`, async ({
    page,
  }) => {
    const problems = collectConsoleProblems(page);
    await signIn(page, persona.username, persona.password);

    const links = await notificationLinks(page);
    test.info().annotations.push({ type: 'link kinds', description: [...links.keys()].join(' ') });
    // The parent and the treasurer have no visible seeded notifications (M2a.0 counts).
    if (NO_NOTIFICATIONS.has(persona.username)) expect(links.size).toBe(0);
    else expect(links.size).toBeGreaterThan(0);

    for (const href of links.values()) {
      await page.goto('/notifications');
      await page
        .getByRole('list', { name: 'Your notifications' })
        .locator(`a[href="${href}"]`)
        .first()
        .click();
      await expectLanded(page, href);
    }
    expect(problems).toEqual([]);
  });
}

test('the profile security anchor works when opened directly', async ({ page }) => {
  const problems = collectConsoleProblems(page);
  await signIn(page, 'member.demo', 'Demo!Member2026');
  await page.goto('/profile#security');
  await expect(page.locator('#security')).toBeInViewport();
  await expect(page.getByRole('heading', { name: 'Change password' })).toBeVisible();
  expect(problems).toEqual([]);
});
