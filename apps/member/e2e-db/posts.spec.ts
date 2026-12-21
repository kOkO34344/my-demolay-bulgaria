import path from 'node:path';

import {
  expect,
  test,
  type Browser,
  type BrowserContext,
  type Page,
  type TestInfo,
} from '@playwright/test';

import { collectConsoleProblems } from './support/console';
import { uniqueName } from './support/data';
import { apiAs, signInAs as signInAsPersona } from './support/session';

/**
 * M4a.6 posts against the local stack: an officer writes a draft with a photo and submits it, the
 * chairman returns it with a note and later publishes, a member reads it with the photo loaded and
 * the unread badge falls; a stale edit in two contexts; the public sign-off by an adult while a
 * minor author cannot. Post ids are UUIDs; nothing here types a mock id.
 */

const PHOTO = path.resolve(import.meta.dirname, 'fixtures/post-photo.png');
const CHAPTER_1 = 'c0a00000-0000-4000-8000-000000000001';

/** Signs in; the onboarding questions would otherwise come first for a person who has not answered them. */
async function signInAs(page: Page, key: string): Promise<void> {
  expect((await (await apiAs(key)).rpc('onboarding_skip')).error).toBeNull();
  await signInAsPersona(page, key);
}

/** A second browser context for another persona (the Playwright `use` options are copied over). */
async function pageAs(
  browser: Browser,
  testInfo: TestInfo,
  key: string,
): Promise<{ page: Page; context: BrowserContext; problems: string[] }> {
  const { baseURL, locale, timezoneId, viewport } = testInfo.project.use;
  const context = await browser.newContext({
    baseURL,
    locale,
    timezoneId,
    ...(viewport ? { viewport } : {}),
  });
  const page = await context.newPage();
  const problems = collectConsoleProblems(page);
  await signInAs(page, key);
  return { page, context, problems };
}

const translations = (title: string) => ({
  en: { title, summary: 'A short summary.', body: 'The full text of the post.' },
  bg: { title: `${title} (bg)`, summary: 'Кратко резюме.', body: 'Пълният текст на публикацията.' },
});

function postInput(title: string, overrides: Record<string, unknown> = {}) {
  return {
    translations: translations(title),
    audience: { scope: 'chapter', chapterIds: [CHAPTER_1], visibility: 'all_members' },
    pinned: false,
    attachments: [],
    relatedIds: [],
    photos: [],
    publicMirror: false,
    ...overrides,
  };
}

/** Creates a draft through the API as `key` and returns its id and `updatedAt`. */
async function createDraft(
  key: string,
  title: string,
  overrides: Record<string, unknown> = {},
): Promise<{ id: string; updatedAt: string }> {
  const client = await apiAs(key);
  const result = await client.rpc('create_post', {
    p_input: postInput(title, overrides),
    p_request_id: crypto.randomUUID(),
  });
  if (result.error) throw new Error(`create_post as ${key}: ${result.error.message}`);
  return result.data as { id: string; updatedAt: string };
}

async function publishAs(key: string, id: string): Promise<Record<string, unknown>> {
  const client = await apiAs(key);
  const result = await client.rpc('publish_post', {
    p_id: id,
    p_request_id: crypto.randomUUID(),
  });
  if (result.error) throw new Error(`publish_post as ${key}: ${result.error.message}`);
  return result.data as Record<string, unknown>;
}

async function fillBothLanguages(page: Page, title: string) {
  await page.getByRole('textbox', { name: /^Title/ }).fill(title);
  await page.getByRole('textbox', { name: /^Summary/ }).fill('A short summary.');
  await page.getByRole('textbox', { name: /^Body/ }).fill('The full text of the post.');
  await page.getByRole('tab', { name: /^Bulgarian/ }).click();
  await page.getByRole('textbox', { name: /^Title/ }).fill(`${title} (bg)`);
  await page.getByRole('textbox', { name: /^Summary/ }).fill('Кратко резюме.');
  await page.getByRole('textbox', { name: /^Body/ }).fill('Пълният текст на публикацията.');
}

async function expectLoadedImage(page: Page, name: string | RegExp) {
  const image = page.getByRole('img', { name });
  await expect(image.first()).toBeVisible();
  await expect
    .poll(() => image.first().evaluate((el: HTMLImageElement) => el.naturalWidth))
    .toBeGreaterThan(0);
}

test.describe('post lifecycle', () => {
  test.skip(({ isMobile }) => isMobile, 'the desktop project runs the full set');

  test('draft with a photo, submit, return, resubmit, publish, read with the photo', async ({
    page,
    browser,
  }, testInfo) => {
    const problems = collectConsoleProblems(page);
    const title = uniqueName('Photo post');
    await signInAs(page, 'u-officer');
    await page.goto('/content/new');
    await expect(page.getByRole('heading', { level: 1, name: 'New post' })).toBeVisible();
    await fillBothLanguages(page, title);

    await page.getByTestId('photo-input').setInputFiles(PHOTO);
    await page.getByRole('textbox', { name: 'Photo 1: description in English' }).fill('A gradient');
    await page
      .getByRole('textbox', { name: 'Photo 1: description in Bulgarian' })
      .fill('Цветен преход');

    const actions = page.getByRole('group', { name: 'Actions' });
    await actions.getByRole('button', { name: 'Save draft' }).click();
    await expect(page.getByText('Draft saved.')).toBeVisible();
    await expect(page.getByRole('heading', { level: 1, name: 'Edit post' })).toBeVisible();
    const postId = /\/content\/([0-9a-f-]{36})\/edit/.exec(page.url())?.[1];
    expect(postId).toBeTruthy();

    // The photo is in the bucket and comes back through a signed URL, no data: URL is left.
    await page.reload();
    await expect(page.getByRole('heading', { level: 1, name: 'Edit post' })).toBeVisible();
    await expect
      .poll(() =>
        page
          .locator('img[width]')
          .first()
          .evaluate((el: HTMLImageElement) => ({ ok: el.naturalWidth > 0, src: el.src })),
      )
      .toMatchObject({ ok: true });
    expect(await page.locator('img[src^="data:"]').count()).toBe(0);

    await actions.getByRole('button', { name: 'Submit for review' }).click();
    await expect(page.getByText('Post submitted for review.')).toBeVisible();

    // The chairman returns it with a note.
    const chairman = await pageAs(browser, testInfo, 'u-advisor');
    await chairman.page.goto(`/content/${postId}/edit`);
    await expect(chairman.page.getByRole('heading', { level: 1, name: 'Edit post' })).toBeVisible();
    const chairmanActions = chairman.page.getByRole('group', { name: 'Actions' });
    await chairmanActions.getByRole('button', { name: 'Return to draft' }).click();
    const returnDialog = chairman.page.getByRole('alertdialog', { name: 'Return to the author' });
    await returnDialog.getByLabel('Note for the author').fill('Please add the date.');
    await returnDialog.getByRole('button', { name: 'Return to draft' }).click();
    await expect(chairman.page.getByText('Post returned to the author.')).toBeVisible();

    // The author sees the note and resubmits.
    await page.reload();
    await expect(page.getByText('Please add the date.')).toBeVisible();
    await page
      .getByRole('group', { name: 'Actions' })
      .getByRole('button', { name: 'Submit for review' })
      .click();
    await expect(page.getByText('Post submitted for review.')).toBeVisible();

    // The chairman publishes.
    await chairman.page.reload();
    await chairmanActions.getByRole('button', { name: 'Publish' }).click();
    await chairman.page
      .getByRole('alertdialog', { name: 'Publish this post?' })
      .getByRole('button', { name: 'Publish' })
      .click();
    await expect(chairman.page.getByText('Post published.')).toBeVisible();
    expect(chairman.problems).toEqual([]);
    await chairman.context.close();

    // A member of the chapter reads it, with the photo loaded; the unread badge falls.
    const member = await pageAs(browser, testInfo, 'u-member');
    await member.page.goto('/news');
    const card = member.page.getByRole('article').filter({ hasText: title });
    await expect(card.getByText('Unread')).toBeVisible();
    await expectLoadedImage(member.page, 'A gradient');
    await card.getByRole('link', { name: title }).click();
    await expect(member.page.getByRole('heading', { level: 1, name: title })).toBeVisible();
    await expectLoadedImage(member.page, 'A gradient');
    await member.page.getByRole('link', { name: 'Back to news' }).first().click();
    await expect(
      member.page.getByRole('article').filter({ hasText: title }).getByText('Unread'),
    ).toHaveCount(0);
    expect(member.problems).toEqual([]);
    await member.context.close();

    expect(problems).toEqual([]);
  });

  test('a stale edit in two contexts shows the conflict and offers a reload', async ({
    page,
    browser,
  }, testInfo) => {
    const problems = collectConsoleProblems(page);
    const title = uniqueName('Stale post');
    const draft = await createDraft('u-officer', title);
    await signInAs(page, 'u-officer');
    await page.goto(`/content/${draft.id}/edit`);
    await expect(page.getByRole('textbox', { name: /^Title/ })).toHaveValue(title);

    const other = await pageAs(browser, testInfo, 'u-officer');
    await other.page.goto(`/content/${draft.id}/edit`);
    await other.page.getByRole('textbox', { name: /^Title/ }).fill(`${title} edited elsewhere`);
    await other.page
      .getByRole('group', { name: 'Actions' })
      .getByRole('button', { name: 'Save draft' })
      .click();
    await expect(other.page.getByText('Changes saved.')).toBeVisible();
    await other.context.close();

    await page.getByRole('textbox', { name: /^Title/ }).fill(`${title} my version`);
    await page
      .getByRole('group', { name: 'Actions' })
      .getByRole('button', { name: 'Save draft' })
      .click();
    await expect(
      page.getByText(
        'This post was changed by someone else while you were editing. Reload it and try again.',
      ),
    ).toBeVisible();
    await page.getByRole('button', { name: 'Reload the latest version' }).click();
    await expect(page.getByRole('textbox', { name: /^Title/ })).toHaveValue(
      `${title} edited elsewhere`,
    );
    // Both writes are console-quiet except the one 409 the browser logs for the stale save.
    expect(problems.filter((p) => !/409|Failed to load resource/.test(p))).toEqual([]);
    void other.problems;
  });

  test('an adult approver signs off the public mirror of a minor author, who cannot', async ({
    page,
    browser,
  }, testInfo) => {
    const title = uniqueName('Public post');
    // u-s03 is a minor council member; u-s01 may publish but not approve, so the post waits.
    const draft = await createDraft('u-s03', title, { publicMirror: true });
    const published = await publishAs('u-s01', draft.id);
    expect(published.publicState).toBe('awaiting_adult');

    const minorClient = await apiAs('u-s03');
    const refused = await minorClient.rpc('approve_post_public', {
      p_id: draft.id,
      p_request_id: crypto.randomUUID(),
    });
    expect(refused.error?.code).toBe('PT403');

    const minor = await pageAs(browser, testInfo, 'u-s03');
    await minor.page.goto(`/content/${draft.id}/edit`);
    await expect(minor.page.getByRole('heading', { level: 1, name: 'Edit post' })).toBeVisible();
    await expect(minor.page.getByRole('button', { name: 'Approve for public site' })).toHaveCount(
      0,
    );
    await minor.context.close();

    const problems = collectConsoleProblems(page);
    await signInAs(page, 'u-advisor');
    await page.goto(`/content/${draft.id}/edit`);
    await page.getByRole('button', { name: 'Approve for public site' }).click();
    await page
      .getByRole('alertdialog', { name: 'Approve for the public site?' })
      .getByRole('button', { name: 'Approve for public site' })
      .click();
    await expect(page.getByText('Approved for the public site.')).toBeVisible();
    expect(problems).toEqual([]);
  });
});

test('@mobile a member reads the chapter feed and marking read drops the unread badge', async ({
  page,
}) => {
  const problems = collectConsoleProblems(page);
  const title = uniqueName('Feed post');
  const draft = await createDraft('u-advisor', title);
  await publishAs('u-advisor', draft.id);

  await signInAs(page, 'u-member');
  await page.goto('/news');
  const card = page.getByRole('article').filter({ hasText: title });
  await expect(card.getByText('Unread')).toBeVisible();
  await card.getByRole('link', { name: title }).click();
  await expect(page.getByRole('heading', { level: 1, name: title })).toBeVisible();
  await page.goto('/news');
  await expect(
    page.getByRole('article').filter({ hasText: title }).getByText('Unread'),
  ).toHaveCount(0);
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  expect(overflow).toBeLessThanOrEqual(0);
  expect(problems).toEqual([]);
});
