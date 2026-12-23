import { expect, test, type Page } from '@playwright/test';

/**
 * Mobile pass: every route of the member area on the phone project at 390 and 320 px. Each one must
 * fit the width with no sideways scroll, log no console errors, and keep inputs at 16 px or more
 * (so iOS does not zoom). The main fields carry the keyboard hints a phone needs. The routes come
 * from `ROUTE_PATTERNS`, with the fictional ids of the seed data in place of the parameters.
 */

const WIDTHS = [
  { width: 390, height: 844 },
  { width: 320, height: 640 },
] as const;

const PARENT_INVITE = 'c1a10000000000000000000000000003';
const PUBLIC_ROUTES = [
  '/login',
  '/signup',
  '/forgot-password',
  `/invite/${PARENT_INVITE}`,
] as const;
const MEMBER_ROUTES = [
  '/',
  '/news',
  '/events',
  '/events/new',
  '/events/ev-ch1-meeting-next',
  '/events/ev-ch1-installation/edit',
  '/events/ev-ch1-past-meeting/attendance',
  '/chapter',
  '/resources',
  '/notifications',
  '/profile',
  '/welcome',
  '/more',
  '/workspace',
  '/content',
  '/content/new',
  '/members',
  '/invitations',
  '/verification',
  '/verification?view=minors',
  '/helpdesk',
  '/helpdesk/queue',
  '/search?q=a',
  '/admin',
  '/admin/members',
  '/admin/chapters',
  '/admin/content',
  '/admin/events',
  '/admin/roles',
  '/admin/permissions',
  '/admin/mappings',
  '/admin/translations',
  '/admin/audit',
  '/admin/sync',
  '/admin/people',
  '/admin/waves',
  '/this-page-does-not-exist',
] as const;

function collectConsoleProblems(page: Page): string[] {
  const problems: string[] = [];
  page.on('console', (message) => {
    if (message.type() === 'error' || message.type() === 'warning')
      problems.push(`${message.type()}: ${message.text()}`);
  });
  page.on('pageerror', (error) => problems.push(`pageerror: ${error.message}`));
  return problems;
}

/** Sideways overflow in px (0 when the page fits), and the visible fields under 16 px. */
async function measure(page: Page) {
  return page.evaluate(() => {
    const root = document.documentElement;
    const small = [...document.querySelectorAll('input, select, textarea')]
      .filter((el) => {
        const type = el.getAttribute('type');
        if (type === 'hidden' || type === 'checkbox' || type === 'radio' || type === 'file')
          return false;
        const box = el.getBoundingClientRect();
        return box.width > 1 && box.height > 1 && parseFloat(getComputedStyle(el).fontSize) < 16;
      })
      .map((el) => el.getAttribute('name') ?? el.id);
    return { overflow: root.scrollWidth - root.clientWidth, small };
  });
}

/** Client-side navigation keeps the mock database of the tab; it is also much quicker than a reload. */
async function navigate(page: Page, route: string) {
  await page.evaluate((to) => {
    window.history.pushState({}, '', to);
    window.dispatchEvent(new PopStateEvent('popstate'));
  }, route);
  await expect(page.locator('main h1, [data-page-heading]').first()).toBeVisible();
}

async function expectFits(page: Page, route: string, size: string) {
  const { overflow, small } = await measure(page);
  expect(overflow, `${route} at ${size}: sideways overflow in px`).toBeLessThanOrEqual(0);
  expect(small, `${route} at ${size}: fields under 16 px`).toEqual([]);
}

function field(page: Page, name: string) {
  return page.locator(`input[name="${name}"]`);
}

test.describe('mobile pass', () => {
  test.skip(({}, testInfo) => testInfo.project.name !== 'mobile', 'phone project only');

  for (const size of WIDTHS) {
    test(`every route fits ${size.width} px with the right keyboards`, async ({ page }) => {
      test.setTimeout(120_000);
      const problems = collectConsoleProblems(page);
      const label = `${size.width} px`;
      await page.setViewportSize(size);

      // Signed out.
      for (const route of PUBLIC_ROUTES) {
        await page.goto(route);
        await expect(page.locator('h1').first()).toBeVisible();
        await expectFits(page, route, label);
      }
      await page.goto('/login');
      await expect(field(page, 'username')).toHaveAttribute('autocomplete', 'username');
      await expect(field(page, 'username')).toHaveAttribute('autocapitalize', 'none');
      await expect(field(page, 'password')).toHaveAttribute('autocomplete', 'current-password');
      await page.goto('/signup');
      await expect(field(page, 'firstName')).toHaveAttribute('autocomplete', 'given-name');
      await expect(field(page, 'lastName')).toHaveAttribute('autocomplete', 'family-name');
      await expect(field(page, 'birthDate')).toHaveAttribute('type', 'date');
      await expect(field(page, 'birthDate')).toHaveAttribute('autocomplete', 'bday');
      await page.goto(`/invite/${PARENT_INVITE}`);
      const parent = field(page, 'parentEmail');
      await expect(parent).toHaveAttribute('type', 'email');
      await expect(parent).toHaveAttribute('inputmode', 'email');

      // Signed in as the administrator, who can open every screen.
      await page.goto('/login');
      await field(page, 'username').fill('admin.demo');
      await page.locator('input[type="password"]').first().fill('Demo!Admin2026');
      await page.locator('form button[type="submit"]').first().click();
      await expect(page).toHaveURL(/\/$/);
      // The welcome toast slides in from the edge: the page must not widen while it does.
      await expectFits(page, '/ (welcome toast)', label);
      for (const route of MEMBER_ROUTES) {
        await navigate(page, route);
        await expectFits(page, route, label);
        if (route === '/profile') {
          const phone = field(page, 'phone');
          await expect(phone).toHaveAttribute('type', 'tel');
          await expect(phone).toHaveAttribute('inputmode', 'tel');
          await expect(phone).toHaveAttribute('autocomplete', 'tel');
          await expect(field(page, 'newPassword')).toHaveAttribute('autocomplete', 'new-password');
        }
        if (route === '/events/ev-ch1-installation/edit')
          await expect(field(page, 'capacity')).toHaveAttribute('inputmode', 'numeric');
      }
      expect(problems).toEqual([]);
    });
  }

  test('the top bar and the bottom navigation are one-handed targets of 44 px or more', async ({
    page,
  }) => {
    await page.goto('/login');
    await field(page, 'username').fill('member.demo');
    await page.locator('input[type="password"]').first().fill('Demo!Member2026');
    await page.locator('form button[type="submit"]').first().click();
    await expect(page).toHaveURL(/\/$/);
    const targets = page.locator(
      '[data-slot="mobile-top-bar"] a, [data-slot="mobile-top-bar"] button, [data-slot="mobile-bottom-nav"] a',
    );
    await expect(targets.first()).toBeVisible();
    const sizes = await targets.evaluateAll((nodes) =>
      nodes.map((node) => {
        const box = node.getBoundingClientRect();
        return {
          name: node.getAttribute('aria-label') ?? node.textContent,
          w: box.width,
          h: box.height,
        };
      }),
    );
    expect(sizes.length).toBeGreaterThanOrEqual(7);
    for (const { name, w, h } of sizes) {
      expect(w, `${name} width`).toBeGreaterThanOrEqual(44);
      expect(h, `${name} height`).toBeGreaterThanOrEqual(44);
    }
  });
});
