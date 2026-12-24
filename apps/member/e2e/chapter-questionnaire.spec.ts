import { expect, test, type Page } from '@playwright/test';

/**
 * The beta chapter questionnaire: the administrator switches it on, a member answers from the Home
 * card and the card goes away, then the administrator sees that answer next to the others, applies
 * the meeting place to the chapter and marks the chapter reviewed. The mock database lives in the
 * tab's session storage, so one tab plays every person in turn.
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

test('a member answers, the card goes away, and the administrator applies the meeting place', async ({
  page,
}) => {
  const problems = collectConsoleProblems(page);
  const place = 'Fictional community hall';
  const cardTitle = 'Help us complete the details of your chapter';

  // The administrator switches the questionnaire on.
  await signIn(page, 'admin.demo', 'Demo!Admin2026');
  await page.goto('/admin/chapter-questionnaire');
  await expect(page.getByRole('list', { name: 'Chapters and their answers' })).toBeVisible();
  await page.getByRole('switch', { name: 'Off' }).click();
  await expect(page.getByRole('switch', { name: 'On' })).toBeVisible();
  await signOut(page);

  // A member sees the card and answers.
  await signIn(page, 'member.demo', 'Demo!Member2026');
  await expect(page.getByRole('heading', { level: 2, name: cardTitle })).toBeVisible();
  await page.getByRole('link', { name: 'Answer' }).click();
  await expect(page).toHaveURL(/\/chapter\/questionnaire$/);
  const placeField = page.getByRole('textbox', { name: 'Where does it meet?' });
  await placeField.fill(place);
  await page
    .getByRole('combobox', { name: 'On which day does the chapter usually meet?' })
    .selectOption('thursday');
  await page.getByRole('button', { name: 'Save my answers' }).click();
  await expect(page.getByText('Thank you! Your answers are saved.')).toBeVisible();
  await expect(page).toHaveURL(/\/$/);
  await expect(page.getByRole('heading', { level: 2, name: cardTitle })).toHaveCount(0);
  await signOut(page);

  // The administrator opens the chapter, sees the answer and applies the place.
  await signIn(page, 'admin.demo', 'Demo!Admin2026');
  await page.goto('/admin/chapter-questionnaire');
  await page
    .getByRole('listitem')
    .filter({ hasText: 'Sveta Sofia' })
    .getByRole('link', { name: /^Open the answers of/ })
    .click();
  const table = page.getByRole('table');
  await expect(table.getByText(place)).toBeVisible();
  await table.getByRole('button', { name: /^Apply Meeting place from Martin/ }).click();
  await expect(page.getByText(/^Applied Meeting place from Martin/)).toBeVisible();
  // The first column now shows the chosen place as the chapter's own.
  await expect(
    table
      .getByRole('row', { name: /Meeting place/ })
      .getByRole('cell')
      .first(),
  ).toContainText(place);

  await page.getByRole('button', { name: 'Mark as reviewed' }).click();
  await expect(page.getByRole('button', { name: 'Remove the reviewed mark' })).toBeVisible();

  expect(problems).toEqual([]);
});
