import fs from 'node:fs';
import path from 'node:path';

import { expect, test, type Page } from '@playwright/test';

import { collectConsoleProblems } from './support/console';
import { uniqueName } from './support/data';
import { installFunctionFake } from './support/functions';
import { apiAs, signInAs as signInAsPersona } from './support/session';
import { resetFunctionLimits } from './support/sink';

/**
 * M4a.8 resources against the local stack: an officer uploads a PDF, replaces it with version 1.1,
 * archives and restores it; a member downloads through `resource-download` and the count
 * rises; a chapter officer is never offered rituals and SQL refuses them anyway; a file over 50 MB
 * is refused in the form; the library on a phone. Ids are UUIDs; nothing types a mock id.
 */

const DOC = path.resolve(import.meta.dirname, 'fixtures/doc.pdf');
const CHAPTER_1 = 'c0a00000-0000-4000-8000-000000000001';
const MIB = 1024 * 1024;

/** Signs in; the onboarding questions would otherwise come first. */
async function signInAs(page: Page, key: string): Promise<void> {
  expect((await (await apiAs(key)).rpc('onboarding_skip')).error).toBeNull();
  await signInAsPersona(page, key);
}

interface Created {
  id: string;
}

/** Uploads doc.pdf and creates a resource through the API as `key` (the three steps of the adapter). */
async function createResource(
  key: string,
  title: string,
  overrides: Record<string, unknown> = {},
): Promise<Created> {
  const client = await apiAs(key);
  const chapterId = 'chapterId' in overrides ? overrides.chapterId : CHAPTER_1;
  const bytes = fs.readFileSync(DOC);
  const begin = await client.rpc('begin_resource_upload', {
    p_chapter_id: chapterId,
    p_file_name: 'doc.pdf',
    p_file_type: 'pdf',
    p_file_size: bytes.length,
  });
  if (begin.error) throw new Error(`begin_resource_upload as ${key}: ${begin.error.message}`);
  const reservation = begin.data as { uploadId: string; path: string };
  const upload = await client.storage
    .from('resources')
    .upload(reservation.path, bytes, { contentType: 'application/pdf', upsert: false });
  if (upload.error) throw new Error(`upload as ${key}: ${upload.error.message}`);
  const created = await client.rpc('create_resource', {
    p_upload_id: reservation.uploadId,
    p_input: {
      translations: {
        en: { title, description: 'A test document.' },
        bg: { title: `${title} (bg)`, description: 'Тестов документ.' },
      },
      category: 'meetings',
      language: 'both',
      fileType: 'pdf',
      fileName: 'doc.pdf',
      fileSize: bytes.length,
      version: '1.0',
      chapterId,
      visibility: 'all_members',
      ...overrides,
    },
    p_request_id: crypto.randomUUID(),
  });
  if (created.error) throw new Error(`create_resource as ${key}: ${created.error.message}`);
  return created.data as Created;
}

async function downloadCountOf(key: string, id: string): Promise<number> {
  const result = await (await apiAs(key)).rpc('get_resource', { p_id: id });
  if (result.error) throw new Error(result.error.message);
  return (result.data as { downloadCount: number }).downloadCount;
}

const english = (scope: Pick<Page, 'getByRole'>) => scope.getByRole('group', { name: 'English' });

test.describe('library management', () => {
  test.skip(({ isMobile }) => isMobile, 'the desktop project runs the full set');

  test('an officer uploads a PDF, replaces it with version 1.1, archives and restores it', async ({
    page,
  }) => {
    const problems = collectConsoleProblems(page);
    const title = uniqueName('Hall rota');
    await signInAs(page, 'u-officer');
    await page.goto('/resources');
    await page.getByRole('button', { name: 'New resource' }).click();
    const dialog = page.getByRole('dialog', { name: 'New resource' });

    await english(dialog).getByLabel('Title').fill(title);
    await english(dialog).getByLabel('Description').fill('Who opens the hall.');
    await dialog.getByLabel('File', { exact: true }).setInputFiles(DOC);
    await expect(dialog.getByText('Selected file: doc.pdf')).toBeVisible();
    await dialog.getByRole('button', { name: 'Add resource' }).click();
    await expect(page.getByText('Resource added.')).toBeVisible();

    const heading = page.getByRole('heading', { level: 3, name: title });
    await expect(heading).toBeVisible();
    const card = page.getByRole('article').filter({ has: heading });
    await expect(card.getByRole('definition').filter({ hasText: /^1\.0$/ })).toBeVisible();

    // A new file with the same version is refused by SQL, with the database message in place.
    await page.getByRole('button', { name: `Edit ${title}` }).click();
    const edit = page.getByRole('dialog', { name: 'Edit resource' });
    await edit.getByLabel('File', { exact: true }).setInputFiles(DOC);
    await edit.getByRole('button', { name: 'Save' }).click();
    await expect(edit.getByText('A new file needs a new version number.').first()).toBeVisible();
    await edit.getByRole('textbox', { name: /^Version/ }).fill('1.1');
    await edit.getByRole('button', { name: 'Save' }).click();
    await expect(page.getByText('Resource saved.')).toBeVisible();
    await expect(card.getByRole('definition').filter({ hasText: /^1\.1$/ })).toBeVisible();

    await page.getByRole('button', { name: `Archive ${title}` }).click();
    await page.getByRole('alertdialog').getByRole('button', { name: 'Archive' }).click();
    await expect(page.getByText('Resource archived.')).toBeVisible();
    await expect(heading).toHaveCount(0);
    await page.getByRole('switch', { name: 'Show archived' }).click();
    await expect(heading).toBeVisible();
    await page.getByRole('button', { name: `Restore ${title}` }).click();
    await page.getByRole('alertdialog').getByRole('button', { name: 'Restore' }).click();
    await expect(page.getByText('Resource restored.')).toBeVisible();
    // The browser logs the deliberate 422 (same version) by itself.
    expect(
      problems.filter((p) => !/422 \(resourcesDb\.errors\.versionUnchanged\)/.test(p)),
    ).toEqual([]);
  });

  test('a chapter officer is not offered rituals, and SQL refuses them anyway', async ({
    page,
  }) => {
    const problems = collectConsoleProblems(page);
    await signInAs(page, 'u-officer');
    await page.goto('/resources');
    await page.getByRole('button', { name: 'New resource' }).click();
    await page.getByRole('combobox', { name: /^Category/ }).click();
    const options = await page.getByRole('option').allTextContents();
    expect(options).toContain('Meetings');
    expect(options).not.toContain('Rituals');

    const client = await apiAs('u-officer');
    const begin = await client.rpc('begin_resource_upload', {
      p_chapter_id: CHAPTER_1,
      p_file_name: 'ritual.pdf',
      p_file_type: 'pdf',
      p_file_size: 551,
    });
    expect(begin.error).toBeNull();
    const reservation = begin.data as { uploadId: string; path: string };
    await client.storage
      .from('resources')
      .upload(reservation.path, fs.readFileSync(DOC), { contentType: 'application/pdf' });
    const refused = await client.rpc('create_resource', {
      p_upload_id: reservation.uploadId,
      p_input: {
        translations: { en: { title: uniqueName('Ritual'), description: '' } },
        category: 'rituals',
        language: 'both',
        fileType: 'pdf',
        fileName: 'ritual.pdf',
        fileSize: 551,
        version: '1.0',
        chapterId: CHAPTER_1,
        visibility: 'all_members',
      },
      p_request_id: crypto.randomUUID(),
    });
    expect(refused.error?.code).toBe('PT403');
    expect(problems).toEqual([]);
  });

  test('a file over 50 MB is refused in the form, in English and in Bulgarian', async ({
    page,
  }, testInfo) => {
    const big = testInfo.outputPath('big.bin');
    fs.mkdirSync(path.dirname(big), { recursive: true });
    fs.closeSync(fs.openSync(big, 'w'));
    fs.truncateSync(big, 51 * MIB);

    await signInAs(page, 'u-officer');
    await page.goto('/resources');
    await page.getByRole('button', { name: 'New resource' }).click();
    const dialog = page.getByRole('dialog', { name: 'New resource' });
    await dialog.getByLabel('File', { exact: true }).setInputFiles(big);
    await expect(
      dialog.getByText('The file is too large. Choose a file of at most 50 MB.'),
    ).toBeVisible();

    // The same refusal in Bulgarian.
    await dialog.getByRole('button', { name: 'Cancel' }).click();
    await page.getByRole('radio', { name: 'BG (Български)' }).click();
    await page.getByRole('button', { name: 'Нов ресурс' }).click();
    await page.getByLabel('Файл', { exact: true }).setInputFiles(big);
    await expect(page.getByText('Файлът е твърде голям. Изберете файл до 50 MB.')).toBeVisible();
    fs.rmSync(big, { force: true });
  });
});

test.describe('downloads', () => {
  test.skip(({ isMobile }) => isMobile, 'the desktop project runs the full set');

  test('a member downloads through the function and the count rises', async ({ page }) => {
    const problems = collectConsoleProblems(page);
    const title = uniqueName('Welcome pack');
    const created = await createResource('u-officer', title);
    resetFunctionLimits();
    await signInAs(page, 'u-member');
    await page.goto(`/resources?q=${encodeURIComponent(title)}`);
    const card = page
      .getByRole('listitem')
      .filter({ has: page.getByRole('heading', { name: title }) });
    await expect(card.getByText('0 downloads')).toBeVisible();

    const [download] = await Promise.all([
      page.waitForEvent('download'),
      card.getByRole('button', { name: /^Download / }).click(),
    ]);
    expect(download.suggestedFilename()).toBe('doc.pdf');
    await expect(page.getByText('Download started.')).toBeVisible();
    await expect(card.getByText('1 download', { exact: true })).toBeVisible();
    expect(await downloadCountOf('u-member', created.id)).toBe(1);
    expect(problems).toEqual([]);
  });

  test('a ritual download names the reader it is watermarked for', async ({ page }) => {
    const problems = collectConsoleProblems(page);
    const title = uniqueName('Ritual card');
    await createResource('u-national-officer', title, { category: 'rituals', chapterId: null });
    resetFunctionLimits();
    await signInAs(page, 'u-member');
    await page.goto(`/resources?q=${encodeURIComponent(title)}`);
    const [download] = await Promise.all([
      page.waitForEvent('download'),
      page.getByRole('button', { name: /^Download / }).click(),
    ]);
    expect(download.suggestedFilename()).toBe('doc.pdf');
    await expect(
      page.getByText(/Download started\. The file is watermarked for .+\./),
    ).toBeVisible();
    expect(problems).toEqual([]);
  });

  test('without the function the page says downloads are not connected and the count stays', async ({
    page,
    context,
  }) => {
    const problems = collectConsoleProblems(page);
    const title = uniqueName('Unconnected');
    const created = await createResource('u-officer', title);
    // The gateway answers 404 for a function that is not deployed.
    await installFunctionFake(context, 'resource-download', () => ({
      status: 404,
      body: { message: 'Requested function was not found' },
    }));
    await signInAs(page, 'u-member');
    await page.goto(`/resources?q=${encodeURIComponent(title)}`);
    await page.getByRole('button', { name: /^Download / }).click();
    await expect(
      page.getByText("This isn't connected yet. It will work once the service is set up."),
    ).toBeVisible();
    expect(await downloadCountOf('u-member', created.id)).toBe(0);
    // The browser logs the 404 of the missing function itself.
    expect(problems.filter((p) => !/Failed to load resource/.test(p))).toEqual([]);
  });
});

test.describe('visibility', () => {
  test.skip(({ isMobile }) => isMobile, 'the desktop project runs the full set');

  test('a leadership-only document is hidden from a member and shown to the officer', async ({
    page,
  }) => {
    const problems = collectConsoleProblems(page);
    const title = uniqueName('Leaders only');
    await createResource('u-officer', title, { visibility: 'leadership' });
    await signInAs(page, 'u-member');
    await page.goto(`/resources?q=${encodeURIComponent(title)}`);
    await expect(page.getByText('No results', { exact: true })).toBeVisible();
    const officer = await apiAs('u-officer');
    const list = await officer.rpc('list_resources', { p_search: title });
    expect((list.data as { total: number }).total).toBe(1);
    expect(problems).toEqual([]);
  });
});

test('@mobile a member browses the library and filters it', async ({ page }) => {
  const problems = collectConsoleProblems(page);
  const title = uniqueName('Phone doc');
  await createResource('u-officer', title);
  await signInAs(page, 'u-member');
  await page.goto('/resources');
  await expect(page.getByRole('heading', { level: 1, name: 'Resources' })).toBeVisible();
  await page.getByRole('searchbox', { name: 'Search resources' }).fill(title);
  await expect(page.getByRole('heading', { level: 3, name: title })).toBeVisible();
  await expect(page.getByRole('heading', { level: 3 })).toHaveCount(1);
  await expect(page.getByRole('button', { name: 'New resource' })).toHaveCount(0);
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  expect(overflow).toBeLessThanOrEqual(0);
  expect(problems).toEqual([]);
});
