import { expect, test, type Locator, type Page } from '@playwright/test';

/**
 * Event editor (M2b.1): the Chairman creates, saves, publishes, edits and cancels an event, and
 * completes a seeded draft; the Secretary and national staff see what their permissions allow;
 * the Cancel and Publish dialogs work by keyboard; the form survives a language switch and does
 * not scroll sideways on phones. The mock database lives in the tab's session storage.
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

const ADVISOR = ['advisor.demo', 'Demo!Advisor2026'] as const;
const OFFICER = ['officer.demo', 'Demo!Officer2026'] as const;
const NATIONAL = ['national.officer.demo', 'Demo!National2026'] as const;

async function expectNoHorizontalScroll(page: Page) {
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  expect(overflow).toBeLessThanOrEqual(0);
}

const actions = (page: Page) => page.getByRole('group', { name: 'Actions' });

async function fillEnglish(page: Page, title: string) {
  await page.getByRole('tab', { name: /^English/ }).click();
  await page.getByRole('textbox', { name: /^Title/ }).fill(title);
  await page.getByRole('textbox', { name: /^Summary/ }).fill('A short walk with friends.');
  await page.getByRole('textbox', { name: /^Description/ }).fill('Bring water and a snack.');
  await page.getByRole('textbox', { name: /^Place name/ }).fill('Vitosha park');
}

async function fillBulgarian(page: Page, title: string) {
  await page.getByRole('tab', { name: /^Bulgarian/ }).click();
  await page.getByRole('textbox', { name: /^Title/ }).fill(title);
  await page.getByRole('textbox', { name: /^Summary/ }).fill('Кратка разходка с приятели.');
  await page.getByRole('textbox', { name: /^Description/ }).fill('Носете вода и храна.');
  await page.getByRole('textbox', { name: /^Place name/ }).fill('Парк Витоша');
}

test('the Chairman creates, saves, publishes, edits and cancels an event', async ({ page }) => {
  const problems = collectConsoleProblems(page);
  await signIn(page, ...ADVISOR);
  await page.goto('/events');
  await page.getByRole('link', { name: 'New event' }).click();
  await expect(page).toHaveURL(/\/events\/new$/);
  await expect(actions(page)).toBeVisible();

  const title = 'Spring hike';
  await fillEnglish(page, title);
  await fillBulgarian(page, 'Пролетен поход');
  await page.getByLabel('Start date').fill('2027-04-10');
  await page.getByLabel('Start time').fill('09:00');
  await expect(page.getByLabel('End time')).toHaveValue('11:00');
  await page.getByRole('radio', { name: 'Limit the number of places' }).click();
  await page.getByLabel(/Number of places/).fill('20');
  await actions(page).getByRole('button', { name: 'Save draft' }).click();

  await expect(page.getByText('Draft saved.').first()).toBeVisible();
  await expect(page).toHaveURL(/\/events\/ev-[^/]+\/edit$/);

  await page.goto('/events?tab=drafts');
  await expect(page.getByRole('radio', { name: 'Drafts' })).toHaveAttribute('data-state', 'on');
  await page.getByRole('link', { name: title }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Edit event' })).toBeVisible();

  await actions(page).getByRole('button', { name: 'Publish' }).click();
  await page
    .getByRole('alertdialog', { name: 'Publish this event?' })
    .getByRole('button', { name: 'Publish' })
    .click();
  await expect(page.getByRole('heading', { level: 1, name: title })).toBeVisible();
  await expect(page.getByText('Published').first()).toBeVisible();

  await page.getByRole('link', { name: 'Edit' }).click();
  await page.getByLabel(/Number of places/).fill('25');
  await actions(page).getByRole('button', { name: 'Save changes' }).click();
  await expect(page.getByText('Changes saved.').first()).toBeVisible();

  await actions(page).getByRole('button', { name: 'Cancel event' }).click();
  const dialog = page.getByRole('alertdialog', { name: 'Cancel this event?' });
  await dialog.getByRole('textbox', { name: /Reason for cancelling/ }).fill('The hall is closed.');
  await dialog.getByRole('button', { name: 'Cancel event' }).click();
  await expect(page.getByText('This event has been cancelled')).toBeVisible();
  await expect(page.getByText('The hall is closed.')).toBeVisible();
  expect(problems).toEqual([]);
});

test('the Chairman completes the draft bazaar and publishes it', async ({ page }) => {
  const problems = collectConsoleProblems(page);
  await signIn(page, ...ADVISOR);
  await page.goto('/events?tab=drafts');
  await page.getByRole('link', { name: /bazaar/i }).click();
  await expect(actions(page)).toBeVisible();
  await fillBulgarian(page, 'Коледен базар');
  await page.getByRole('tab', { name: /^English/ }).click();
  const place = page.getByRole('textbox', { name: /^Place name/ });
  if ((await place.inputValue()) === '') await place.fill('Community hall');
  await actions(page).getByRole('button', { name: 'Publish' }).click();
  await page
    .getByRole('alertdialog', { name: 'Publish this event?' })
    .getByRole('button', { name: 'Publish' })
    .click();
  await expect(page).toHaveURL(/\/events\/ev-ch1-draft-bazaar$/);
  await expect(page.getByText('Draft', { exact: true })).toHaveCount(0);
  expect(problems).toEqual([]);
});

test('the Secretary has no New event button, no editor and no Edit link', async ({ page }) => {
  const problems = collectConsoleProblems(page);
  await signIn(page, ...OFFICER);
  await page.goto('/events');
  await expect(page.getByRole('radio', { name: 'Upcoming' })).toBeVisible();
  await expect(page.getByRole('link', { name: 'New event' })).toHaveCount(0);
  await expect(page.getByRole('radio', { name: 'Drafts' })).toHaveCount(0);

  await page.goto('/events/new');
  await expect(
    page.getByRole('heading', { level: 1, name: "You don't have access to this page" }),
  ).toBeVisible();

  await page.goto('/events/ev-ch1-installation');
  await expect(page.getByRole('link', { name: 'Attendance' })).toBeVisible();
  await expect(page.getByRole('link', { name: 'Edit' })).toHaveCount(0);
  expect(problems).toEqual([]);
});

test('national staff choose between National and every chapter', async ({ page }) => {
  const problems = collectConsoleProblems(page);
  await signIn(page, ...NATIONAL);
  await page.goto('/events/new');
  await expect(actions(page)).toBeVisible();
  await page.getByRole('combobox', { name: /Organised by/ }).click();
  const options = page.getByRole('option');
  await expect(options.filter({ hasText: 'National' })).toHaveCount(1);
  expect(await options.count()).toBeGreaterThan(2);
  await page.keyboard.press('Escape');
  expect(problems).toEqual([]);
});

/** Opens a dialog from the keyboard and checks Tab stays inside and Escape returns focus. */
async function expectDialogByKeyboard(page: Page, trigger: Locator, name: string) {
  await trigger.focus();
  await page.keyboard.press('Enter');
  const dialog = page.getByRole('alertdialog', { name });
  await expect(dialog).toBeVisible();
  for (let i = 0; i < 8; i++) {
    await page.keyboard.press(i % 4 === 3 ? 'Shift+Tab' : 'Tab');
    expect(await dialog.evaluate((el) => el.contains(document.activeElement))).toBe(true);
  }
  await page.keyboard.press('Escape');
  await expect(dialog).toBeHidden();
  await expect(trigger).toBeFocused();
}

test('the Cancel and Publish dialogs work by keyboard alone', async ({ page }) => {
  const problems = collectConsoleProblems(page);
  await signIn(page, ...ADVISOR);
  await page.goto('/events/ev-ch1-installation/edit');
  await expect(actions(page)).toBeVisible();
  await expectDialogByKeyboard(
    page,
    actions(page).getByRole('button', { name: 'Cancel event' }),
    'Cancel this event?',
  );

  await page.goto('/events/ev-ch1-draft-bazaar/edit');
  await expect(actions(page)).toBeVisible();
  await expectDialogByKeyboard(
    page,
    actions(page).getByRole('button', { name: 'Publish' }),
    'Publish this event?',
  );
  expect(problems).toEqual([]);
});

test('the form keeps its values when the language changes', async ({ page }, testInfo) => {
  test.skip(
    testInfo.project.name === 'mobile',
    'On phones the language switch is on the More page, which leaves the form.',
  );
  const problems = collectConsoleProblems(page);
  await signIn(page, ...ADVISOR);
  await page.goto('/events/new');
  await expect(actions(page)).toBeVisible();
  await page.getByRole('textbox', { name: /^Title/ }).fill('Kept title');
  await page.getByLabel('Start date').fill('2027-05-01');
  await page
    .getByRole('radio', { name: /Български/ })
    .first()
    .click();
  await expect(page.getByRole('heading', { level: 1, name: 'Ново събитие' })).toBeVisible();
  await expect(page.getByRole('textbox', { name: /^Заглавие/ })).toHaveValue('Kept title');
  await expect(page.getByLabel('Начална дата')).toHaveValue('2027-05-01');
  expect(problems).toEqual([]);
});

for (const width of [390, 320]) {
  test(`no horizontal scroll at ${width} px, and focused fields clear the action bar`, async ({
    page,
  }) => {
    const problems = collectConsoleProblems(page);
    await page.setViewportSize({ width, height: 700 });
    await signIn(page, ...ADVISOR);
    await page.goto('/events/new');
    await expect(actions(page)).toBeVisible();
    await expectNoHorizontalScroll(page);

    await page.getByLabel('Deadline date').focus();
    await page.getByRole('switch', { name: /Online event/ }).click();
    const url = page.getByLabel(/Meeting link/);
    await url.focus();
    for (const field of [page.getByLabel('Deadline date'), url]) {
      await field.focus();
      const covered = await field.evaluate((element) => {
        const bar = document.querySelector('[role="group"][aria-label="Actions"]');
        if (!bar) return false;
        const a = element.getBoundingClientRect();
        const b = bar.getBoundingClientRect();
        return a.bottom > b.top && a.top < b.bottom;
      });
      expect(covered).toBe(false);
    }
    await expectNoHorizontalScroll(page);
    expect(problems).toEqual([]);
  });
}

test('the event form does not scroll sideways in Bulgarian at 360 px', async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 780 });
  await page.goto('/login');
  await page.getByLabel('Username').fill('advisor.demo');
  await page.getByRole('textbox', { name: 'Password' }).fill('Demo!Advisor2026');
  await page.getByRole('button', { name: 'Sign in' }).click();
  await page.goto('/more');
  await page.getByRole('radio', { name: /Български/ }).click();
  await page.goto('/events/ev-ch1-installation/edit');
  await expect(page.getByRole('tablist')).toBeVisible();
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  expect(overflow).toBeLessThanOrEqual(0);
});
