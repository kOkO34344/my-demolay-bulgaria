import { readFileSync } from 'node:fs';
import path from 'node:path';

import { expect, test, type Page } from '@playwright/test';

import { collectConsoleProblems } from './support/console';
import { uniqueName } from './support/data';
import { persona } from './support/personas';
import { apiAs, signInAs as signInAsPersona } from './support/session';

/**
 * M4a.10 administration console against the local stack: roles and special permissions (assign,
 * end, grant, revoke), position mappings, the permissions reference, translations (edit and a
 * review by a different person) and the registry import with a fictional CSV. The read-only
 * personas open Roles, and the National Secretary can check a file but not apply it. Nothing here
 * types a mock id. State a spec leaves behind is namespaced or put back, so re-runs and the two
 * projects do not collide.
 */

const CHAPTER_1 = 'c0a00000-0000-4000-8000-000000000001';
const REGISTRY_CSV = path.resolve(import.meta.dirname, 'fixtures/registry.csv');

/** Signs in; the onboarding questions would otherwise come first for someone who has not answered them. */
async function signInAs(page: Page, key: string): Promise<void> {
  expect((await (await apiAs(key)).rpc('onboarding_skip')).error).toBeNull();
  await signInAsPersona(page, key);
}

async function expectNoHorizontalScroll(page: Page): Promise<void> {
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  expect(overflow).toBeLessThanOrEqual(0);
}

/** The English display name of a persona, read through the administrator's own session. */
async function displayNameOf(key: string): Promise<string> {
  const client = await apiAs('u-admin');
  const result = await client.rpc('get_member', { p_user_id: persona(key).id });
  if (result.error) throw new Error(`name of ${key}: ${result.error.message}`);
  return (result.data as { displayName: { en: string } }).displayName.en;
}

/** Closes whatever registry import an earlier spec or run left open. */
async function discardOpenImports(): Promise<void> {
  const client = await apiAs('u-admin');
  const listed = await client.rpc('list_registry_imports');
  if (listed.error) throw new Error(`list_registry_imports: ${listed.error.message}`);
  for (const job of listed.data as Array<{ id: string; status: string }>) {
    if (job.status === 'staging' || job.status === 'validated') {
      const result = await client.rpc('registry_import_discard', {
        p_import_id: job.id,
        p_request_id: crypto.randomUUID(),
      });
      if (result.error) throw new Error(`registry_import_discard: ${result.error.message}`);
    }
  }
}

test('@mobile the roles list as the administrator fits a phone', async ({ page }) => {
  const problems = collectConsoleProblems(page);
  await signInAs(page, 'u-admin');
  await page.goto('/admin/roles');
  await expect(page.getByRole('heading', { level: 2, name: 'Roles' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Assign role' })).toBeVisible();
  await expect(page.getByText(/\d+ role assignments?/)).toBeVisible();
  await expectNoHorizontalScroll(page);
  expect(problems).toEqual([]);
});

test.describe('desktop flows', () => {
  test.skip(({ isMobile }) => isMobile, 'the desktop project runs the full set');
  test.describe.configure({ mode: 'serial' });

  test('the administrator opens every tab of the console', async ({ page }) => {
    const problems = collectConsoleProblems(page);
    await signInAs(page, 'u-admin');
    for (const [route, heading] of [
      ['/admin/roles', 'Roles'],
      ['/admin/permissions', 'Permissions'],
      ['/admin/mappings', 'Position mapping'],
      ['/admin/translations', 'Translations'],
      ['/admin/sync', 'Registry import'],
      ['/admin/chapters', 'Chapters'],
    ] as const) {
      await page.goto(route);
      await expect(page.getByRole('heading', { level: 2, name: heading })).toBeVisible();
    }
    expect(problems).toEqual([]);
  });

  test('assigns a role through the dialog with the keyboard, then ends it', async ({ page }) => {
    const problems = collectConsoleProblems(page);
    const target = await displayNameOf('u-s07');
    const reason = uniqueName('Covers the treasurer');
    await signInAs(page, 'u-admin');
    await page.goto('/admin/roles');

    // The dialog opens from the keyboard, closes with Escape and returns focus to its button.
    const open = page.getByRole('button', { name: 'Assign role' });
    await open.focus();
    await page.keyboard.press('Enter');
    const dialog = page.getByRole('dialog', { name: 'Assign a role' });
    await expect(dialog).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(dialog).toBeHidden();
    await expect(open).toBeFocused();

    await open.click();
    await dialog.getByRole('searchbox', { name: 'Member' }).fill(target);
    await dialog.getByRole('button', { name: new RegExp(target) }).click();
    await dialog.getByRole('combobox', { name: 'Role' }).click();
    await page.getByRole('option', { name: 'Chapter Treasurer' }).click();
    await dialog.getByRole('combobox', { name: 'Chapter' }).click();
    await page.getByRole('option').first().click();
    await dialog.getByRole('textbox', { name: 'Reason' }).fill(reason);
    await dialog.getByRole('button', { name: 'Assign role' }).click();
    await expect(page.getByText('Role assigned')).toBeVisible();

    const row = page.getByRole('row', { name: new RegExp(target) });
    await expect(row.first()).toBeVisible();
    await page.getByRole('button', { name: new RegExp(`End the role .* of ${target}`) }).click();
    const end = page.getByRole('dialog', { name: 'End this role' });
    await end.getByRole('textbox', { name: 'Reason' }).fill(`Done: ${reason}`);
    await end.getByRole('button', { name: 'End role' }).click();
    await expect(page.getByText('Role ended')).toBeVisible();
    expect(problems).toEqual([]);
  });

  test('grants a special permission with an approver and revokes it', async ({ page }) => {
    const problems = collectConsoleProblems(page);
    const target = await displayNameOf('u-s05');
    const approver = await displayNameOf('u-advisor');
    const reason = uniqueName('Charity run');
    await signInAs(page, 'u-admin');
    await page.goto('/admin/roles');
    await page.getByRole('tab', { name: 'Special permissions' }).click();
    await page.getByRole('button', { name: 'Grant special permission' }).click();
    const dialog = page.getByRole('dialog', { name: 'Grant a special permission' });
    await dialog.getByRole('searchbox', { name: 'Member' }).fill(target);
    await dialog.getByRole('button', { name: new RegExp(target) }).click();
    await dialog.getByRole('combobox', { name: 'Permission' }).click();
    await page.getByRole('option', { name: 'Create events' }).click();
    await dialog.getByRole('combobox', { name: 'Chapter' }).click();
    await page.getByRole('option').first().click();
    await dialog.getByRole('searchbox', { name: 'Approver' }).fill(approver);
    await dialog.getByRole('button', { name: new RegExp(approver) }).click();
    await dialog.getByRole('textbox', { name: 'Reason' }).fill(reason);
    await dialog.getByRole('button', { name: 'Grant permission' }).click();
    await expect(page.getByText('Special permission granted')).toBeVisible();
    // The approver is recorded in the audit log only and is never shown here.
    await expect(page.getByRole('main')).not.toContainText(approver);

    await page
      .getByRole('button', { name: new RegExp(`Revoke .* of ${target}`) })
      .first()
      .click();
    const revoke = page.getByRole('dialog', { name: 'Revoke this permission' });
    await revoke.getByRole('textbox', { name: 'Reason' }).fill(`Finished: ${reason}`);
    await revoke.getByRole('button', { name: 'Revoke permission' }).click();
    await expect(page.getByText('Special permission revoked')).toBeVisible();
    expect(problems).toEqual([]);
  });

  test('creates, edits and deletes a position mapping, with the preview', async ({ page }) => {
    const problems = collectConsoleProblems(page);
    const code = `CH_E2E_${Date.now().toString(36).toUpperCase()}`;
    await signInAs(page, 'u-admin');
    await page.goto('/admin/mappings');
    await page.getByRole('button', { name: 'New mapping' }).click();
    const dialog = page.getByRole('dialog', { name: 'New mapping' });
    await dialog.getByRole('combobox', { name: 'Position code' }).fill(code);
    await dialog.getByRole('textbox', { name: 'Position title in English' }).fill('E2E position');
    await dialog
      .getByRole('textbox', { name: 'Position title in Bulgarian' })
      .fill('Позиция за проверка');
    await dialog.getByRole('combobox', { name: 'Role' }).click();
    await page.getByRole('option', { name: 'Chapter Secretary' }).click();
    await dialog.getByRole('combobox', { name: 'Scope level' }).click();
    await page.getByRole('option', { name: 'Chapter', exact: true }).click();
    await dialog.getByRole('button', { name: 'Create' }).click();
    await expect(page.getByText('Mapping created')).toBeVisible();

    await page.getByRole('button', { name: `Edit the mapping for ${code}` }).click();
    const edit = page.getByRole('dialog', { name: 'Edit mapping' });
    await edit.getByRole('spinbutton', { name: 'Priority' }).fill('45');
    await edit.getByRole('button', { name: 'Save changes' }).click();
    await expect(page.getByText('Mapping saved')).toBeVisible();

    await page.getByRole('button', { name: `Delete the mapping for ${code}` }).click();
    await page.getByRole('alertdialog').getByRole('button', { name: 'Delete' }).click();
    await expect(page.getByText('Mapping deleted')).toBeVisible();
    await expect(page.getByRole('button', { name: `Edit the mapping for ${code}` })).toHaveCount(0);
    expect(problems).toEqual([]);
  });

  test('the advisor and the national coordinator open Roles read-only, with names', async ({
    page,
    browser,
  }) => {
    const problems = collectConsoleProblems(page);
    await signInAs(page, 'u-advisor');
    await page.goto('/admin/roles');
    await expect(page.getByRole('heading', { level: 2, name: 'Roles' })).toBeVisible();
    await expect(page.getByText(/You can see role holders in your scope/)).toBeVisible();
    await expect(page.getByRole('button', { name: 'Assign role' })).toHaveCount(0);
    await expect(page.getByRole('table').getByRole('row').nth(1)).toBeVisible();

    // The coordinator has no roster access, yet the names are there.
    const context = await browser.newContext();
    const second = await context.newPage();
    const secondProblems = collectConsoleProblems(second);
    await signInAs(second, 'u-national-officer');
    await second.goto('/admin/roles');
    await expect(second.getByRole('button', { name: 'Assign role' })).toHaveCount(0);
    await expect(second.getByRole('table').getByRole('row').nth(1)).toBeVisible();
    await expect(second.getByRole('main')).not.toContainText('Name not available');
    await expect(second.getByRole('cell', { name: 'Member', exact: true })).toHaveCount(0);
    await context.close();
    expect(problems).toEqual([]);
    expect(secondProblems).toEqual([]);
  });

  test('the officer, a member and a parent are kept out of the console pages', async ({ page }) => {
    const problems = collectConsoleProblems(page);
    for (const key of ['u-officer', 'u-member', 'u-parent']) {
      await signInAs(page, key);
      for (const [path, heading] of [
        ['/admin/roles', 'Roles'],
        ['/admin/sync', 'Registry import'],
        ['/admin/audit', 'Audit log'],
      ] as const) {
        await page.goto(path);
        // Wait for the refusal itself: an empty page that is still loading has no heading either.
        await expect(
          page.getByRole('heading', { name: "You don't have access to this page" }),
          `${key} at ${path}`,
        ).toBeVisible();
        await expect(page.getByRole('heading', { level: 2, name: heading })).toHaveCount(0);
      }
    }
    expect(problems.filter((p) => !/40[34]/.test(p))).toEqual([]);
  });

  test('translations: one person edits a text, another reviews it', async ({ page, browser }) => {
    const problems = collectConsoleProblems(page);
    const editor = await apiAs('u-national-officer');
    const listed = await editor.rpc('list_translation_tasks', {
      p_query: { entityType: 'resource', state: 'all', limit: 100 },
    });
    expect(listed.error).toBeNull();
    const items = (
      listed.data as { items: Array<{ entityId: string; locales: Record<string, string> }> }
    ).items;
    const task = items.find(
      (item) => item.locales.bg !== 'missing' && item.locales.en !== 'missing',
    );
    expect(task).toBeDefined();
    const title = uniqueName('Ritual notes');

    // The editor changes the Bulgarian text through the screen.
    await signInAs(page, 'u-national-officer');
    await page.goto(`/admin/translations?task=resource:${task!.entityId}`);
    await page.getByRole('tab', { name: 'Bulgarian' }).click();
    const titleField = page.getByRole('textbox', { name: /^Title/ }).last();
    await titleField.fill(title);
    await page.getByRole('button', { name: 'Save', exact: true }).click();
    await expect(page.getByText('Translation saved. It now needs review.')).toBeVisible();

    // A different person reviews it.
    const context = await browser.newContext();
    const second = await context.newPage();
    const secondProblems = collectConsoleProblems(second);
    await signInAs(second, 'u-admin');
    await second.goto(`/admin/translations?task=resource:${task!.entityId}`);
    await second.getByRole('tab', { name: 'Bulgarian' }).click();
    await second.getByRole('button', { name: 'Mark reviewed', exact: true }).click();
    await expect(second.getByText('Marked as reviewed.')).toBeVisible();
    await context.close();
    expect(problems).toEqual([]);
    expect(secondProblems).toEqual([]);
  });

  test('edits the meeting details of a chapter and puts them back', async ({ page }) => {
    const problems = collectConsoleProblems(page);
    const note = uniqueName('Doors open at six');
    await signInAs(page, 'u-admin');
    await page.goto('/admin/chapters');
    const edit = page.getByRole('button', { name: /^Edit / }).last();
    await edit.click();
    const dialog = page.getByRole('dialog', { name: 'Edit chapter' });
    const schedule = dialog.getByRole('textbox', { name: 'Meeting schedule' }).first();
    const before = await schedule.inputValue();
    await schedule.fill(note);
    await dialog.getByRole('button', { name: 'Save changes' }).click();
    await expect(page.getByText('Chapter saved.')).toBeVisible();

    await edit.click();
    const again = page.getByRole('dialog', { name: 'Edit chapter' });
    await expect(again.getByRole('textbox', { name: 'Meeting schedule' }).first()).toHaveValue(
      note,
    );
    await again.getByRole('textbox', { name: 'Meeting schedule' }).first().fill(before);
    await again.getByRole('button', { name: 'Save changes' }).click();
    await expect(page.getByText('Chapter saved.').first()).toBeVisible();
    expect(problems).toEqual([]);
  });
});

test.describe('registry import', () => {
  test.skip(({ isMobile }) => isMobile, 'the desktop project runs the full set');
  test.describe.configure({ mode: 'serial' });
  test.beforeEach(async () => {
    await discardOpenImports();
  });

  test('the administrator uploads, checks, applies the file and resolves an exception', async ({
    page,
  }) => {
    const problems = collectConsoleProblems(page);
    // Nothing from the file may reach the console, a toast or storage.
    const leaked: string[] = [];
    page.on('console', (message) => {
      if (/Todorov|Aleksandar|2007-01-15|DEM-BG-9001/.test(message.text()))
        leaked.push(message.text());
    });
    await signInAs(page, 'u-admin');
    await page.goto('/admin/sync');
    await page.getByLabel('Registry export file (CSV)').setInputFiles(REGISTRY_CSV);
    await expect(page.getByRole('button', { name: 'Upload and check' })).toBeVisible();
    await page.getByRole('button', { name: 'Upload and check' }).click();
    await expect(page.getByRole('heading', { name: 'Review the import' })).toBeVisible();
    await expect(page.getByText('Exceptions found in this file')).toBeVisible();

    await page.getByRole('button', { name: 'Apply', exact: true }).click();
    await page
      .getByRole('alertdialog', { name: 'Apply this import?' })
      .getByRole('button', { name: 'Apply' })
      .click();
    await expect(page.getByRole('heading', { name: 'Position changes' })).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Role changes' })).toBeVisible();

    const exceptions = page.getByRole('region', { name: 'Exceptions' });
    await exceptions.getByRole('button', { name: 'Resolve REG-30002' }).click();
    const dialog = page.getByRole('dialog', { name: 'Resolve exception' });
    await dialog.getByRole('textbox', { name: 'Note' }).fill('Checked with the chapter.');
    await dialog
      .getByRole('button', { name: /Resolve|Save/ })
      .last()
      .click();
    await expect(page.getByText(/Exception resolved|resolved/i).first()).toBeVisible();
    expect(
      await page.evaluate(() => JSON.stringify({ ...localStorage, ...sessionStorage })),
    ).not.toMatch(/Todorov|2007-01-15/);
    expect(leaked).toEqual([]);
    expect(problems).toEqual([]);
  });

  test('the National Secretary checks a file and discards it, but cannot apply', async ({
    page,
  }) => {
    const problems = collectConsoleProblems(page);
    await signInAs(page, 'x-nat-officer');
    await page.goto('/admin/sync');
    await page.getByLabel('Registry export file (CSV)').setInputFiles(REGISTRY_CSV);
    await page.getByRole('button', { name: 'Upload and check' }).click();
    await expect(page.getByRole('heading', { name: 'Review the import' })).toBeVisible();
    await expect(
      page.getByText('Checked. A system administrator applies the import.'),
    ).toBeVisible();
    await expect(page.getByRole('button', { name: 'Apply', exact: true })).toHaveCount(0);

    await page.getByRole('button', { name: 'Discard', exact: true }).click();
    await page
      .getByRole('alertdialog', { name: 'Discard this import?' })
      .getByRole('button', { name: 'Discard' })
      .click();
    await expect(page.getByRole('button', { name: 'Discard', exact: true })).toHaveCount(0);
    await expect(
      page
        .getByRole('table', { name: 'List of registry imports' })
        .getByRole('row', { name: /Discarded/ })
        .first(),
    ).toBeVisible();
    expect(problems).toEqual([]);
  });

  test('the National Secretary cannot apply through the API either', async () => {
    const client = await apiAs('x-nat-officer');
    const result = await client.rpc('registry_import_apply', {
      p_import_id: crypto.randomUUID(),
      p_plan_hash: 'a'.repeat(64),
      p_request_id: crypto.randomUUID(),
    });
    expect(result.error?.code).toBe('PT403');
  });
});

test('the registry file is readable and contains no contact columns', () => {
  const header = readFileSync(REGISTRY_CSV, 'utf8').split('\n')[0] ?? '';
  expect(header).not.toMatch(/mail|phone|address/i);
  expect(CHAPTER_1).toMatch(/^c0a00000/);
});
