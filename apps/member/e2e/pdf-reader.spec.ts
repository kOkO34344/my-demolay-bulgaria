import { expect, test, type Page } from '@playwright/test';

/**
 * The in-app PDF reader. A member opens a PDF from the library, the reader draws page 1 on a canvas
 * with pdf.js (its worker is a same-origin asset, so the production CSP, which `vite preview`
 * serves, lets it run), moves to page 2, and closes. The demo document is generated in memory and
 * fictional; nothing is downloaded. Runs on the desktop and the mobile project.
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

test('a member reads a PDF in the app, moves to page 2 and closes it', async ({ page }) => {
  const problems = collectConsoleProblems(page);
  await page.goto('/login');
  await page.getByLabel('Username').fill('member.demo');
  await page.getByRole('textbox', { name: 'Password' }).fill('Demo!Member2026');
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page).toHaveURL(/\/$/);
  await page.goto('/resources');

  // Only PDFs can be read; the zip keeps Download alone.
  await expect(page.getByRole('button', { name: /^Read Logo pack/ })).toHaveCount(0);
  await page.getByRole('button', { name: /^Read New member welcome guide/ }).click();

  const dialog = page.getByRole('dialog', { name: 'Reading New member welcome guide' });
  await expect(dialog).toBeVisible();
  const first = dialog.getByRole('img', { name: /^Page 1 of 3/ });
  await expect(first).toBeVisible();

  // The canvas really has pixels: the frame colour is drawn near its top-left corner.
  await expect
    .poll(() =>
      first.evaluate((canvas: HTMLCanvasElement) => {
        const { data } = canvas
          .getContext('2d')!
          .getImageData(Math.floor(canvas.width / 2), Math.floor(canvas.height / 2), 1, 1);
        return data[3];
      }),
    )
    .toBeGreaterThan(0);

  await expect(dialog.getByRole('button', { name: 'Previous page' })).toBeDisabled();
  await dialog.getByRole('button', { name: 'Next page' }).click();
  await expect(dialog.getByRole('img', { name: /^Page 2 of 3/ })).toBeVisible();
  await expect(dialog.getByRole('textbox', { name: 'Page' })).toHaveValue('2');

  await dialog.getByRole('button', { name: 'Zoom in' }).click();
  await expect(dialog.getByText('Zoom 125%')).toBeVisible();
  await expect(dialog.getByRole('button', { name: 'Download' })).toBeVisible();

  await dialog.getByRole('button', { name: 'Close' }).click();
  await expect(dialog).toHaveCount(0);
  await expect(page.getByRole('button', { name: /^Read New member welcome guide/ })).toBeFocused();

  // Escape closes it too.
  await page.getByRole('button', { name: /^Read New member welcome guide/ }).click();
  await expect(page.getByRole('dialog')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog')).toHaveCount(0);

  expect(problems).toEqual([]);
});
