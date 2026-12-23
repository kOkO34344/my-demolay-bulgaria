import { expect, type Locator, type Page } from '@playwright/test';

/** No horizontal scrolling at the two phone widths; the viewport is put back afterwards. */
export async function expectReflow(page: Page): Promise<void> {
  const before = page.viewportSize();
  for (const width of [390, 320]) {
    await page.setViewportSize({ width, height: 844 });
    await expect
      .poll(() =>
        page.evaluate(
          () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
        ),
      )
      .toBeLessThanOrEqual(0);
  }
  if (before) await page.setViewportSize(before);
}

/** Activates a control the way a keyboard user does. */
export async function pressOn(control: Locator): Promise<void> {
  // Retried: a dialog that has just changed its layout (dialog or drawer by width) remounts.
  await expect(async () => {
    await control.focus();
    await expect(control).toBeFocused({ timeout: 500 });
  }).toPass();
  await control.press('Enter');
}

/** Opens a dialog by keyboard, closes it with Escape, checks focus returns, and opens it again. */
export async function openByKeyboard(trigger: Locator, dialog: Locator): Promise<void> {
  await pressOn(trigger);
  await expect(dialog).toBeVisible();
  await trigger.page().keyboard.press('Escape');
  await expect(dialog).toBeHidden();
  await expect(trigger).toBeFocused();
  await trigger.press('Enter');
  await expect(dialog).toBeVisible();
}
