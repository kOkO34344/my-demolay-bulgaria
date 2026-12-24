import { expect, type Page } from '@playwright/test';

/** Shared steps of the dues specs (M2f). Every account is a fictional demo account. */

export const MEMBER = ['member.demo', 'Demo!Member2026'] as const;
export const PARENT = ['parent.demo', 'Demo!Parent2026'] as const;
export const TREASURER = ['treasurer.demo', 'Demo!Treasurer2026'] as const;
export const CHAIRMAN = ['advisor.demo', 'Demo!Advisor2026'] as const;
export const COORDINATOR = ['national.officer.demo', 'Demo!National2026'] as const;
export const ADMIN = ['admin.demo', 'Demo!Admin2026'] as const;
export const DENIED = "You don't have access to this page";

/** 10 January 2027 in Sofia: the first dues month has been charged. */
export const JANUARY_2027 = new Date('2027-01-10T10:00:00+02:00');

export function collectConsoleProblems(page: Page): string[] {
  const problems: string[] = [];
  page.on('console', (message) => {
    if (message.type() === 'error' || message.type() === 'warning')
      problems.push(`${message.type()}: ${message.text()}`);
  });
  page.on('pageerror', (error) => problems.push(`pageerror: ${error.message}`));
  return problems;
}

export async function signIn(page: Page, [username, password]: readonly [string, string]) {
  await page.goto('/login');
  await page.getByLabel('Username').fill(username);
  await page.getByRole('textbox', { name: 'Password' }).fill(password);
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page).toHaveURL(/\/$/);
}

export async function signOut(page: Page) {
  await page.goto('/more');
  await page.getByRole('main').getByRole('button', { name: 'Sign out' }).click();
  await expect(page).toHaveURL(/\/login$/);
}

export async function noHorizontalScroll(page: Page, widths: readonly number[] = [390, 320]) {
  const fits = () =>
    page.evaluate(
      () => document.documentElement.scrollWidth <= document.documentElement.clientWidth,
    );
  const size = page.viewportSize();
  for (const width of widths) {
    await page.setViewportSize({ width, height: size?.height ?? 844 });
    expect(await fits(), `${page.url()}: no horizontal scroll at ${width}px`).toBe(true);
  }
  await page.setViewportSize(size ?? { width: 390, height: 844 });
}

/** The Treasurer records a transfer from a pasted reference; returns the toast text with the receipt number. */
export async function recordTransfer(page: Page, reference: string, amount: string) {
  await page.goto('/treasury?tab=payments');
  await page.getByRole('main').getByRole('button', { name: 'Record payment' }).click();
  const dialog = page.getByRole('dialog', { name: 'Record a payment' });
  await dialog.getByRole('textbox', { name: 'Payment reference (optional)' }).fill(reference);
  await dialog.getByRole('button', { name: /DEM-BG-10421/ }).click();
  await dialog.getByRole('textbox', { name: 'Amount in euro' }).fill(amount);
  await dialog.getByRole('button', { name: 'Record payment' }).click();
  const toast = page.getByText(/^Payment recorded\. Receipt DM-R-2027-\d{6}\.$/);
  await expect(toast).toBeVisible();
  return (await toast.textContent()) ?? '';
}
