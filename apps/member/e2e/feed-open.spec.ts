import { expect, test, type Page } from '@playwright/test';

/**
 * Open feed (M2i.6): a parent and an active member write a post for the own chapter from the News
 * page and submit it; the editor offers Save draft and Submit for review and never Publish; the
 * author sees it wait for approval; the Chairman publishes it and the chapter reads it. The mock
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

async function writeAndSubmit(page: Page, title: string) {
  await page.goto('/news');
  await page.getByRole('link', { name: 'Write a post' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'New post' })).toBeVisible();
  const actions = page.getByRole('group', { name: 'Actions' });
  await expect(actions.getByRole('button', { name: 'Save draft' })).toBeVisible();
  await expect(actions.getByRole('button', { name: 'Submit for review' })).toBeVisible();
  await expect(actions.getByRole('button', { name: 'Publish' })).toHaveCount(0);
  await page.getByRole('textbox', { name: /^Title/ }).fill(title);
  await page.getByRole('textbox', { name: /^Summary/ }).fill('A short note for the chapter.');
  await page.getByRole('textbox', { name: /^Body/ }).fill('Everyone is welcome to join us.');
  await page.getByRole('tab', { name: /^Bulgarian/ }).click();
  await page.getByRole('textbox', { name: /^Title/ }).fill(`${title} (bg)`);
  await page.getByRole('textbox', { name: /^Summary/ }).fill('Кратка бележка за обителта.');
  await page.getByRole('textbox', { name: /^Body/ }).fill('Всички са добре дошли.');
  await actions.getByRole('button', { name: 'Submit for review' }).click();
  await expect(page.getByText('Post submitted for review.')).toBeVisible();
}

test('a parent writes a post, sees it wait for approval, the Chairman publishes it', async ({
  page,
}) => {
  const problems = collectConsoleProblems(page);
  const title = 'Parents bake sale';

  await signIn(page, 'parent.demo', 'Demo!Parent2026');
  // The sidebar stays free of the officers' Content Management link.
  await page.goto('/news');
  await expect(page.getByRole('link', { name: 'Content Management' })).toHaveCount(0);
  await writeAndSubmit(page, title);
  await page.goto('/content');
  await expect(page.getByRole('heading', { level: 1, name: 'Content Management' })).toBeVisible();
  const mine = page.getByRole('list', { name: 'My posts' });
  await expect(mine.getByText('Waiting for approval')).toBeVisible();
  // The officers' workspace is closed to a parent.
  await page.goto('/workspace');
  await expect(page.getByRole('heading', { level: 1, name: /don.t have access/i })).toBeVisible();
  await signOut(page);

  await signIn(page, 'advisor.demo', 'Demo!Advisor2026');
  await page.goto('/content');
  await page.getByRole('list', { name: 'To review' }).getByRole('link', { name: title }).click();
  const actions = page.getByRole('group', { name: 'Actions' });
  await actions.getByRole('button', { name: 'Publish' }).click();
  await page
    .getByRole('alertdialog', { name: 'Publish this post?' })
    .getByRole('button', { name: 'Publish' })
    .click();
  await expect(page.getByText('Post published.')).toBeVisible();
  await signOut(page);

  await signIn(page, 'member.demo', 'Demo!Member2026');
  await page.goto('/news');
  await expect(page.getByRole('link', { name: title }).first()).toBeVisible();
  expect(problems).toEqual([]);
});

test('an active member writes a post and cannot publish it', async ({ page }) => {
  const problems = collectConsoleProblems(page);
  await signIn(page, 'member.demo', 'Demo!Member2026');
  await writeAndSubmit(page, 'Hike on Saturday');
  await expect(page.getByRole('heading', { level: 1, name: 'Edit post' })).toBeVisible();
  await expect(page.getByText('This post is waiting for review.')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Publish' })).toHaveCount(0);
  expect(problems).toEqual([]);
});
