import { createHash, randomBytes } from 'node:crypto';

import { expect, test, type Page } from '@playwright/test';

import { adminClient } from './support/admin';
import { collectConsoleProblems } from './support/console';
import { persona } from './support/personas';
import { apiAs, signInAs } from './support/session';

/**
 * M2d.9 the people registry and the rollout waves against the local stack: the sysadmin searches, opens a
 * person by keyboard and loads restricted data on a press; the waves page shows the three waves and a
 * counts-only preview; a chapter chairman is refused at the route. Fictional people only. Sending
 * (`claim-send`) is not served by the local stack and is covered by the Deno tests.
 */

const RUN = randomBytes(3).toString('hex');
const SURNAME = `Pavlov${RUN}`;

async function expectNoHorizontalScroll(page: Page) {
  for (const width of [390, 320]) {
    await page.setViewportSize({ width, height: 844 });
    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    );
    expect(overflow, `no horizontal scroll at ${width}px`).toBeLessThanOrEqual(0);
  }
}

test.beforeAll(async () => {
  const key = `m2d9-${SURNAME}`.toLowerCase();
  const { error } = await adminClient().rpc('service_person_import', {
    p: {
      people: [
        {
          core: {
            importKey: key,
            demId: null,
            firstNameEn: 'Plamen',
            lastNameEn: SURNAME,
            firstNameBg: null,
            lastNameBg: null,
            memberType: 'active',
            chapterCode: 'CH-01',
            birthDate: '2006-04-04',
            email: `${key}@example.org`,
            phone: null,
            source: 'manual',
            isFictional: true,
          },
          restricted: {},
          extraColumns: {},
          sourceHash: createHash('sha256').update(key).digest('hex'),
        },
      ],
    },
    p_actor: persona('u-admin').id,
  });
  if (error) throw new Error(`seed failed: ${error.message}`);
  // The first-sign-in questions would redirect every page of the spec.
  for (const key of ['u-admin', 'u-advisor']) {
    expect((await (await apiAs(key)).rpc('onboarding_skip')).error).toBeNull();
  }
});

test.describe('the registry', () => {
  test.skip(({ isMobile }) => isMobile, 'the desktop project runs the full set');

  test('the sysadmin searches, opens a person by keyboard and loads restricted data on a press', async ({
    page,
  }) => {
    const problems = collectConsoleProblems(page);
    await signInAs(page, 'u-admin');
    await page.goto(`/admin/people?q=${SURNAME}`);
    await expect(page.getByRole('heading', { level: 2, name: 'People' })).toBeVisible();
    await expect(page.getByRole('status').filter({ hasText: /1 person/ })).toBeAttached();

    const opener = page.getByRole('button', { name: new RegExp(SURNAME) }).first();
    await opener.focus();
    await page.keyboard.press('Enter');
    const drawer = page.getByRole('dialog');
    await expect(drawer).toBeVisible();
    await expect(page).toHaveURL(/person=/);
    await expect(drawer.getByRole('heading', { level: 3, name: 'Contacts' })).toBeVisible();

    const show = drawer.getByRole('button', { name: 'Show restricted data' });
    await show.focus();
    await page.keyboard.press('Enter');
    await expect(drawer.getByText('This view is recorded.')).toBeVisible();

    await page.keyboard.press('Escape');
    await expect(drawer).toBeHidden();
    await expectNoHorizontalScroll(page);
    expect(problems).toEqual([]);
  });

  test('the waves page shows three waves and a counts-only preview', async ({ page }) => {
    const problems = collectConsoleProblems(page);
    await signInAs(page, 'u-admin');
    await page.goto('/admin/waves');
    await expect(page.getByRole('heading', { level: 2, name: 'Waves' })).toBeVisible();
    await expect(page.getByRole('article')).toHaveCount(3);
    await page.getByRole('button', { name: 'Preview wave 2' }).click();
    await expect(page.getByRole('heading', { name: 'Preview of wave 2' })).toBeVisible();
    await expect(page.locator('body')).not.toContainText('example.org');
    await expectNoHorizontalScroll(page);
    expect(problems).toEqual([]);
  });

  test('a chapter chairman is refused at the people and waves routes', async ({ page }) => {
    await signInAs(page, 'u-advisor');
    for (const url of ['/admin/people', '/admin/waves']) {
      await page.goto(url);
      await expect(
        page.getByRole('heading', { level: 1, name: /don.t have access/i }),
      ).toBeVisible();
      await expect(page.getByRole('table')).toHaveCount(0);
    }
  });
});
