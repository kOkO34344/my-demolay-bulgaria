import { expect, test, type Page } from '@playwright/test';

/**
 * Content (feed with approval flow): an officer writes a post in both languages and submits it,
 * the Chapter Chairman publishes it from "To review", and a member reads it in the feed. The mock
 * database lives in the tab's session storage, so it survives signing out and in again.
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

async function signIn(page: Page, username: string, password: string) {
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

test('an officer writes a post, the Chairman publishes it and a member reads it', async ({
  page,
}) => {
  const problems = collectConsoleProblems(page);
  const title = 'Board games evening';

  await signIn(page, 'officer.demo', 'Demo!Officer2026');
  await page.goto('/content/new');
  await expect(page.getByRole('heading', { level: 1, name: 'New post' })).toBeVisible();
  await page.getByRole('textbox', { name: /^Title/ }).fill(title);
  await page.getByRole('textbox', { name: /^Summary/ }).fill('Bring your favourite game.');
  await page.getByRole('textbox', { name: /^Body/ }).fill('We meet in the hall after the meeting.');
  await page.getByRole('tab', { name: /^Bulgarian/ }).click();
  await page.getByRole('textbox', { name: /^Title/ }).fill('Вечер на настолните игри');
  await page.getByRole('textbox', { name: /^Summary/ }).fill('Донесете любимата си игра.');
  await page.getByRole('textbox', { name: /^Body/ }).fill('Срещаме се в залата след срещата.');
  const actions = page.getByRole('group', { name: 'Actions' });
  await actions.getByRole('button', { name: 'Submit for review' }).click();
  await expect(page.getByText('Post submitted for review.')).toBeVisible();
  await expect(page.getByRole('heading', { level: 1, name: 'Edit post' })).toBeVisible();
  await signOut(page);

  await signIn(page, 'advisor.demo', 'Demo!Advisor2026');
  await page.goto('/content');
  await page.getByRole('list', { name: 'To review' }).getByRole('link', { name: title }).click();
  await actions.getByRole('button', { name: 'Publish' }).click();
  await page
    .getByRole('alertdialog', { name: 'Publish this post?' })
    .getByRole('button', { name: 'Publish' })
    .click();
  await expect(page.getByText('Post published.')).toBeVisible();
  await signOut(page);

  await signIn(page, 'member.demo', 'Demo!Member2026');
  await page.goto('/news');
  await page.getByRole('link', { name: title }).first().click();
  await expect(page.getByRole('heading', { level: 1, name: title })).toBeVisible();
  await expect(page).toHaveTitle(`${title} · My DeMolay Bulgaria`);
  expect(problems).toEqual([]);
});
