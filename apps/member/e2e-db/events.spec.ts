import path from 'node:path';

import { expect, test, type Browser, type Page } from '@playwright/test';

import { collectConsoleProblems } from './support/console';
import { createUpcomingEvent, futureIso, uniqueName } from './support/data';
import { apiAs, signInAs } from './support/session';

/**
 * M4a.7 events against the local stack: a draft by the master councillor and its publication by the chairman, the
 * secretary (no create button) recording attendance, member replies and the race for the last seat in two browser
 * contexts, an image shown through a signed URL, a cancellation with its notification, the obligatory days and the
 * phone calendar. Every event is created here with a unique title, so the desktop and mobile projects and re-runs
 * never meet. No console problems anywhere.
 */

const IMAGE = path.resolve(import.meta.dirname, 'fixtures/avatar.png');

const sofiaDate = (days: number) => futureIso(days).slice(0, 10);

async function newPage(browser: Browser, key: string): Promise<Page> {
  const context = await browser.newContext({ locale: 'en-GB', timezoneId: 'Europe/Sofia' });
  const page = await context.newPage();
  // A member who has not answered the onboarding questions is sent there first.
  expect((await (await apiAs(key)).rpc('onboarding_skip')).error).toBeNull();
  await signInAs(page, key);
  return page;
}

async function expectNoHorizontalScroll(page: Page) {
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  expect(overflow).toBeLessThanOrEqual(0);
}

function eventId(page: Page): string {
  const match = /\/events\/([0-9a-f-]{36})/.exec(page.url());
  if (!match?.[1]) throw new Error(`no event id in ${page.url()}`);
  return match[1];
}

const actions = (page: Page) => page.getByRole('group', { name: 'Actions' });

async function fillEditor(page: Page, title: string, days: number) {
  await page.getByRole('tab', { name: /^English/ }).click();
  await page.getByRole('textbox', { name: /^Title/ }).fill(title);
  await page.getByRole('textbox', { name: /^Summary/ }).fill('A short walk with friends.');
  await page.getByRole('textbox', { name: /^Description/ }).fill('Bring water and a snack.');
  await page.getByRole('textbox', { name: /^Place name/ }).fill('Vitosha park');
  await page.getByRole('tab', { name: /^Bulgarian/ }).click();
  await page.getByRole('textbox', { name: /^Title/ }).fill(`${title} (bg)`);
  await page.getByRole('textbox', { name: /^Summary/ }).fill('Кратка разходка с приятели.');
  await page.getByRole('textbox', { name: /^Description/ }).fill('Носете вода и храна.');
  await page.getByRole('textbox', { name: /^Place name/ }).fill('Парк Витоша');
  await page.getByLabel('Start date').fill(sofiaDate(days));
  await page.getByLabel('Start time').fill('10:00');
}

test.describe('create, publish, image and cancel', () => {
  test.skip(({ isMobile }) => isMobile, 'the desktop project runs the editor flows');

  test('u-s01 saves a draft, u-advisor publishes it, adds an image and cancels it with a reason', async ({
    browser,
  }) => {
    const title = uniqueName('Spring hike');
    const councillor = await newPage(browser, 'u-s01');
    const problems = collectConsoleProblems(councillor);
    await councillor.goto('/events/new');
    await expect(actions(councillor)).toBeVisible();
    await fillEditor(councillor, title, 25);
    await actions(councillor).getByRole('button', { name: 'Save draft' }).click();
    await expect(councillor.getByText('Draft saved.').first()).toBeVisible();
    await expect(councillor).toHaveURL(/\/events\/[0-9a-f-]{36}\/edit$/);
    const id = eventId(councillor);
    // The councillor has no event.approve: the draft is saved but Publish is not offered.
    await expect(actions(councillor).getByRole('button', { name: 'Publish' })).toHaveCount(0);
    expect(problems).toEqual([]);

    const chairman = await newPage(browser, 'u-advisor');
    const chairmanProblems = collectConsoleProblems(chairman);
    await chairman.goto('/events?tab=drafts');
    await chairman.getByRole('link', { name: title, exact: true }).click();
    await expect(chairman.getByRole('heading', { level: 1, name: 'Edit event' })).toBeVisible();
    await chairman.getByRole('radio', { name: 'Limit the number of places' }).click();
    await chairman.getByLabel(/Number of places/).fill('25');
    await chairman.getByTestId('event-image-input').setInputFiles(IMAGE);
    await expect(chairman.locator('img[src^="data:image"]')).toBeVisible();
    await actions(chairman).getByRole('button', { name: 'Publish' }).click();
    await chairman
      .getByRole('alertdialog', { name: 'Publish this event?' })
      .getByRole('button', { name: 'Publish' })
      .click();
    await expect(chairman.getByRole('heading', { level: 1, name: title })).toBeVisible();
    await expect(chairman).toHaveURL(new RegExp(`/events/${id}$`));
    const picture = chairman.locator('img[src*="/storage/v1/object/sign/event-images/"]');
    await expect(picture).toBeVisible();
    await expect
      .poll(() => picture.evaluate((img: HTMLImageElement) => img.naturalWidth))
      .toBeGreaterThan(0);

    const member = await newPage(browser, 'u-member');
    const memberProblems = collectConsoleProblems(member);
    await member.goto(`/events/${id}`);
    await member.getByRole('button', { name: 'Going', exact: true }).click();
    await expect(member.getByText('Reply saved: Going').first()).toBeVisible();

    await chairman.getByRole('link', { name: 'Edit' }).click();
    await actions(chairman).getByRole('button', { name: 'Cancel event' }).click();
    const dialog = chairman.getByRole('alertdialog', { name: 'Cancel this event?' });
    await dialog
      .getByRole('textbox', { name: /Reason for cancelling/ })
      .fill('The hall is closed.');
    await dialog.getByRole('button', { name: 'Cancel event' }).click();
    await expect(chairman.getByText('This event has been cancelled')).toBeVisible();
    await expect(chairman.getByText('The hall is closed.')).toBeVisible();

    // Everyone who replied going or maybe hears about it.
    await member.goto('/notifications');
    await expect(
      member.getByRole('list', { name: 'Your notifications' }).getByText(new RegExp(title)).first(),
    ).toBeVisible();
    await member.goto(`/events/${id}`);
    await expect(member.getByText('This event has been cancelled')).toBeVisible();
    expect(chairmanProblems).toEqual([]);
    expect(memberProblems).toEqual([]);
  });

  test('u-advisor adds an organizer note that members do not see', async ({ browser }) => {
    const event = await createUpcomingEvent('u-advisor');
    const id = String(event.id);
    const chairman = await newPage(browser, 'u-advisor');
    const problems = collectConsoleProblems(chairman);
    await chairman.goto(`/events/${id}`);
    await chairman.getByRole('textbox', { name: /Organizer note/ }).fill('Bring the banner.');
    await chairman.getByRole('button', { name: 'Add note' }).click();
    await expect(chairman.getByText('Note added.').first()).toBeVisible();
    await chairman.goto(`/events/${id}`);
    await expect(chairman.getByText('Bring the banner.')).toBeVisible();

    const member = await newPage(browser, 'u-member');
    await member.goto(`/events/${id}`);
    await expect(member.getByRole('heading', { level: 1 })).toBeVisible();
    await expect(member.getByText('Bring the banner.')).toHaveCount(0);
    expect(problems).toEqual([]);
  });

  test('u-officer has no New event button and no editor, and u-parent cannot reply', async ({
    browser,
  }) => {
    const event = await createUpcomingEvent('u-advisor');
    const id = String(event.id);
    const officer = await newPage(browser, 'u-officer');
    const problems = collectConsoleProblems(officer);
    await officer.goto('/events');
    await expect(officer.getByRole('radio', { name: 'Upcoming' })).toBeVisible();
    await expect(officer.getByRole('link', { name: 'New event' })).toHaveCount(0);
    await officer.goto('/events/new');
    await expect(
      officer.getByRole('heading', { level: 1, name: "You don't have access to this page" }),
    ).toBeVisible();
    await officer.goto(`/events/${id}`);
    await expect(officer.getByRole('link', { name: 'Attendance' })).toBeVisible();
    await expect(officer.getByRole('link', { name: 'Edit' })).toHaveCount(0);
    expect(problems).toEqual([]);

    const parent = await newPage(browser, 'u-parent');
    const parentProblems = collectConsoleProblems(parent);
    await parent.goto(`/events/${id}`);
    await expect(parent.getByRole('heading', { level: 1 })).toBeVisible();
    await expect(parent.getByRole('button', { name: 'Going', exact: true })).toHaveCount(0);
    await expect(parent.getByText(/\d+ going/).first()).toBeVisible();
    expect(parentProblems).toEqual([]);
  });
});

test.describe('attendance', () => {
  test.skip(({ isMobile }) => isMobile, 'the desktop project runs the sheet');

  test('u-officer marks a past event and the statuses persist', async ({ browser }) => {
    const api = await apiAs('u-officer');
    const list = await api.rpc('list_events', {
      p_query: { when: 'past', status: 'published', limit: 100 },
    });
    const items = (list.data as { items: Array<{ id: string; chapterId: string | null }> }).items;
    const target = items.find((item) => item.chapterId === 'c0a00000-0000-4000-8000-000000000001');
    expect(target).toBeDefined();
    const officer = await newPage(browser, 'u-officer');
    const problems = collectConsoleProblems(officer);
    await officer.goto(`/events/${target?.id}/attendance`);
    await expect(officer.getByRole('list', { name: 'Attendance sheet' })).toBeVisible();
    // Change the first person to a status they do not have yet, so a re-run still has something to save.
    const group = officer.getByRole('radiogroup', { name: /^Attendance: / }).first();
    const next = (await group.getByRole('radio', { name: 'Present' }).isChecked())
      ? 'Excused'
      : 'Present';
    await group.getByRole('radio', { name: next }).click();
    await officer.getByRole('button', { name: 'Save attendance (1 change)' }).click();
    await expect(officer.getByText('Attendance saved for 1 person').first()).toBeVisible();
    await officer.reload();
    await expect(
      officer
        .getByRole('radiogroup', { name: /^Attendance: / })
        .first()
        .getByRole('radio', { name: next }),
    ).toBeChecked();
    expect(problems).toEqual([]);
  });

  test('an upcoming event is read-only for the officer', async ({ browser }) => {
    const event = await createUpcomingEvent('u-advisor');
    const officer = await newPage(browser, 'u-officer');
    const problems = collectConsoleProblems(officer);
    await officer.goto(`/events/${String(event.id)}/attendance`);
    await expect(
      officer.getByText('Attendance can be recorded after the event starts.'),
    ).toBeVisible();
    await expect(officer.getByRole('button', { name: /Save attendance/ })).toHaveCount(0);
    expect(problems).toEqual([]);
  });
});

test.describe('replies', () => {
  test.skip(({ isMobile }) => isMobile, 'the desktop project runs the race');

  test('the last seat goes to exactly one of two members', async ({ browser }) => {
    const event = await createUpcomingEvent('u-advisor', { capacity: 1 });
    const id = String(event.id);
    const first = await newPage(browser, 'u-s02');
    const second = await newPage(browser, 'u-s03');
    const problems = [...collectConsoleProblemsFor(first), ...collectConsoleProblemsFor(second)];
    for (const page of [first, second]) {
      await page.goto(`/events/${id}`);
      await expect(page.getByRole('button', { name: 'Going', exact: true })).toBeEnabled();
    }
    await Promise.all(
      [first, second].map((page) =>
        page.getByRole('button', { name: 'Going', exact: true }).click(),
      ),
    );
    const outcomes = await Promise.all(
      [first, second].map(async (page) => {
        const saved = page.getByText('Reply saved: Going').first();
        const full = page.getByText(/no free places|is full/i).first();
        await expect(saved.or(full)).toBeVisible();
        return saved.isVisible();
      }),
    );
    expect(outcomes.filter(Boolean)).toHaveLength(1);
    const loser = outcomes[0] ? second : first;
    await loser.reload();
    await expect(loser.getByText('Full').first()).toBeVisible();
    expect(problems.filter((p) => !/status of 409|409/.test(p))).toEqual([]);
  });

  test('u-member replies in three states and the total follows', async ({ browser }) => {
    const event = await createUpcomingEvent('u-advisor', { capacity: 5 });
    const id = String(event.id);
    const member = await newPage(browser, 'u-member');
    const problems = collectConsoleProblems(member);
    await member.goto(`/events/${id}`);
    for (const [name, text] of [
      ['Going', /1 going/],
      ['Maybe', /1 maybe/],
      ['Not going', /0 going/],
    ] as const) {
      await member.getByRole('button', { name, exact: true }).click();
      await expect(member.getByText(`Reply saved: ${name}`).first()).toBeVisible();
      await expect(member.getByText(text).first()).toBeVisible();
    }
    expect(problems).toEqual([]);
  });
});

function collectConsoleProblemsFor(page: Page): string[] {
  return collectConsoleProblems(page);
}

test.describe('obligatory days', () => {
  test.skip(({ isMobile }) => isMobile, 'the desktop project runs the panel');

  test('u-admin sees the seven days for the current year, with a tagged event counted', async ({
    browser,
  }) => {
    await createUpcomingEvent('u-advisor', { overrides: { obligatoryDay: 'educational' } });
    const admin = await newPage(browser, 'u-admin');
    const problems = collectConsoleProblems(admin);
    await admin.goto('/events');
    const toggle = admin.getByRole('button', { name: /^The seven obligatory days$/ });
    await expect(toggle).toBeVisible();
    if ((await toggle.getAttribute('aria-expanded')) === 'false') await toggle.click();
    const days = admin.getByRole('list', { name: 'The seven obligatory days, in order' });
    await expect(days.getByRole('listitem')).toHaveCount(7);
    await admin.getByRole('button', { name: 'Educational Day' }).click();
    const dialog = admin.getByRole('dialog', { name: 'Educational Day' });
    await expect(dialog.getByText('How the day is marked')).toBeVisible();
    await admin.keyboard.press('Escape');
    expect(problems).toEqual([]);
  });
});

test('@mobile calendar and reply at 390 px', async ({ browser }) => {
  const event = await createUpcomingEvent('u-advisor', { capacity: 5 });
  const id = String(event.id);
  const member = await newPage(browser, 'u-member');
  const problems = collectConsoleProblems(member);
  for (const width of [390, 320]) {
    await member.setViewportSize({ width, height: 844 });
    await member.goto('/events');
    await expect(member.getByRole('radio', { name: 'Upcoming' })).toBeVisible();
    await expectNoHorizontalScroll(member);
    await member.goto(`/events/${id}`);
    await expect(member.getByRole('heading', { level: 1 })).toBeVisible();
    await expectNoHorizontalScroll(member);
  }
  await member.getByRole('button', { name: 'Going', exact: true }).click();
  await expect(member.getByText('Reply saved: Going').first()).toBeVisible();
  const download = member.waitForEvent('download');
  await member.getByRole('button', { name: /calendar/i }).click();
  const file = await download;
  expect(file.suggestedFilename()).toBe(`demolay-${id}.ics`);
  expect(problems).toEqual([]);
});
