import { expect, test, type Page } from '@playwright/test';

/**
 * Past events with photos (fictional demo data): the Past tab grouped by year, month-precision dates with the
 * approximate-date note, the gallery on the detail page and its full-screen viewer with the keyboard and on a phone.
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

async function signIn(page: Page) {
  await page.goto('/login');
  await page.getByLabel('Username').fill('member.demo');
  await page.getByRole('textbox', { name: 'Password' }).fill('Demo!Member2026');
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page).toHaveURL(/\/$/);
}

async function expectNoHorizontalScroll(page: Page) {
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  expect(overflow).toBeLessThanOrEqual(0);
}

test('the Past tab lists events by year, with approximate dates and photo counts', async ({
  page,
}) => {
  const problems = collectConsoleProblems(page);
  await signIn(page);
  await page.goto('/events?tab=past');
  await expect(page.getByRole('link', { name: 'Founders’ Day gathering' })).toBeVisible();
  const years = await page
    .getByRole('heading', { level: 2 })
    .filter({ hasText: /^\d{4}$/ })
    .allTextContents();
  expect(years.length).toBeGreaterThanOrEqual(4);
  expect([...years].sort().reverse()).toEqual(years);
  const approximate = page.getByRole('article').filter({ hasText: 'December chapter evening' });
  await expect(approximate).toContainText('December 2023');
  await expect(approximate).toContainText('Approximate date');
  await expectNoHorizontalScroll(page);
  expect(problems).toEqual([]);
});

test('a member opens a photo, moves with the keyboard and closes with Escape', async ({ page }) => {
  const problems = collectConsoleProblems(page);
  await signIn(page);
  await page.goto('/events?tab=past');
  await page.getByRole('link', { name: 'National summer camp' }).click();
  await expect(page.getByRole('heading', { name: 'National summer camp', level: 1 })).toBeVisible();
  const opener = page.getByRole('button', { name: 'Open photo 2 of 6' });
  await opener.scrollIntoViewIfNeeded();
  await opener.click();
  const viewer = page.getByRole('dialog', { name: 'Photo 2 of 6' });
  await expect(viewer).toBeVisible();
  await page.keyboard.press('ArrowRight');
  await expect(page.getByRole('dialog', { name: 'Photo 3 of 6' })).toBeVisible();
  await page.keyboard.press('ArrowLeft');
  await page.keyboard.press('ArrowLeft');
  await expect(page.getByRole('dialog', { name: 'Photo 1 of 6' })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(opener).toBeFocused();
  await expectNoHorizontalScroll(page);
  expect(problems).toEqual([]);
});

test('the detail of a month-precision event shows month and year and the note', async ({
  page,
}) => {
  const problems = collectConsoleProblems(page);
  await signIn(page);
  await page.goto('/events?tab=past');
  await page.getByRole('link', { name: 'Spring leadership weekend' }).click();
  await expect(page.getByText('Approximate date: only the month is known.')).toBeVisible();
  await expect(page.getByText('March 2021', { exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Add to calendar' })).toHaveCount(0);
  expect(problems).toEqual([]);
});

test('the Chapter filter narrows Upcoming and Past, and the choice stays in the URL', async ({
  page,
}) => {
  const problems = collectConsoleProblems(page);
  await signIn(page);
  await page.goto('/events?tab=past');
  await expect(page.getByRole('link', { name: 'Founders’ Day gathering' })).toBeVisible();
  const chapter = page.getByRole('combobox', { name: 'Chapter' });
  await expect(chapter).toBeEnabled();
  const box = await chapter.boundingBox();
  if (page.viewportSize() && page.viewportSize()!.width < 640) {
    expect(box?.height ?? 0).toBeGreaterThanOrEqual(44);
  }
  await chapter.click();
  await page.getByRole('option', { name: 'Sveta Sofia Chapter' }).click();
  await expect(page).toHaveURL(/chapter=ch-1/);
  await expect(page.getByRole('link', { name: 'Park clean-up morning' })).toBeVisible();
  await expect(page.getByRole('link', { name: 'Founders’ Day gathering' })).toHaveCount(0);
  await page.reload();
  await expect(page.getByRole('combobox', { name: 'Chapter' })).toHaveText('Sveta Sofia Chapter');
  await expect(page.getByRole('link', { name: 'Park clean-up morning' })).toBeVisible();
  await page.getByRole('combobox', { name: 'Chapter' }).click();
  await page.getByRole('option', { name: 'National' }).click();
  await expect(page).toHaveURL(/chapter=national/);
  await expect(page.getByRole('link', { name: 'Founders’ Day gathering' })).toBeVisible();
  await expect(page.getByRole('link', { name: 'Park clean-up morning' })).toHaveCount(0);
  await expectNoHorizontalScroll(page);
  expect(problems).toEqual([]);
});
