import { expect, test, type Page } from '@playwright/test';

import { collectConsoleProblems } from './support/console';
import { apiAs, signInAs as signInAsPersona } from './support/session';

/**
 * M4a.10 the administration console against the local stack: roles with names for people the
 * viewer has no roster access to, the read-only views of the advisor and the national coordinator,
 * mappings, translations and the registry import page. The registry import itself (upload,
 * validate, apply, refusal of the National Secretary) is covered with the real adapter in
 * syncRepository.integration.test.ts. No spec types a mock id.
 */

async function signInAs(page: Page, key: string): Promise<void> {
  expect((await (await apiAs(key)).rpc('onboarding_skip')).error).toBeNull();
  await signInAsPersona(page, key);
}

async function expectNoHorizontalScroll(page: Page): Promise<void> {
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  expect(overflow).toBeLessThanOrEqual(0);
}

test('@mobile u-admin sees the role assignments with names and no overflow', async ({ page }) => {
  const problems = collectConsoleProblems(page);
  await signInAs(page, 'u-admin');
  await page.goto('/admin/roles');
  await expect(page.getByRole('heading', { name: 'Roles', exact: true })).toBeVisible();
  await expect(page.getByText(/\d+ role assignments?/)).toBeVisible();
  await expectNoHorizontalScroll(page);
  expect(problems).toEqual([]);
});

test.describe('desktop flows', () => {
  test.skip(({ isMobile }) => isMobile, 'the desktop project runs the full set');

  test('u-advisor opens Roles read-only for the chapter', async ({ page }) => {
    const problems = collectConsoleProblems(page);
    await signInAs(page, 'u-advisor');
    await page.goto('/admin/roles');
    await expect(page.getByRole('heading', { name: 'Roles', exact: true })).toBeVisible();
    await expect(page.getByText('You can see role holders in your scope.')).toBeVisible();
    await expect(page.getByRole('button', { name: /^Assign/ })).toHaveCount(0);
    expect(problems).toEqual([]);
  });

  test('u-national-officer reads Roles nationally with names, and opens Translations', async ({
    page,
  }) => {
    const problems = collectConsoleProblems(page);
    await signInAs(page, 'u-national-officer');
    await page.goto('/admin/roles');
    await expect(page.getByRole('heading', { name: 'Roles', exact: true })).toBeVisible();
    await expect(page.getByText(/\d+ role assignments?/)).toBeVisible();
    await expect(page.getByRole('button', { name: /^Assign/ })).toHaveCount(0);

    await page.goto('/admin/translations');
    await expect(page.getByRole('heading', { name: 'Translations', exact: true })).toBeVisible();
    expect(problems).toEqual([]);
  });

  test('u-admin opens the mappings and the registry import page', async ({ page }) => {
    const problems = collectConsoleProblems(page);
    await signInAs(page, 'u-admin');
    await page.goto('/admin/mappings');
    await expect(
      page.getByRole('heading', { name: 'Position mappings', exact: true }),
    ).toBeVisible();
    await expect(page.getByText(/\d+ mappings?/)).toBeVisible();

    await page.goto('/admin/sync');
    await expect(page.getByRole('heading', { name: 'Registry import', exact: true })).toBeVisible();
    expect(problems).toEqual([]);
  });

  test('u-officer is refused the roles page', async ({ page }) => {
    await signInAs(page, 'u-officer');
    await page.goto('/admin/roles');
    await expect(page.getByRole('heading', { name: 'Roles', exact: true })).toHaveCount(0);
  });
});
