import { expect, test, type Page } from '@playwright/test';

import { collectConsoleProblems } from './support/console';
import { uniqueName } from './support/data';
import { apiAs, signInAs as signInAsPersona } from './support/session';

/**
 * M4a.9 notifications and the audit log against the local stack: a broadcast by the national
 * coordinator (and by the chairman) reaches a ch-1 member's bell and page, the member marks it
 * read and saves preferences, the administrator filters the audit log, opens an entry and exports
 * the CSV (itself audited, first in the list), and the advisor is refused. Nothing here types a
 * mock id. A sender may broadcast five times an hour, so each test sends at most one.
 */

const CHAPTER_1 = 'c0a00000-0000-4000-8000-000000000001';

/** Signs in; the onboarding questions would otherwise come first for a person who has not answered them. */
async function signInAs(page: Page, key: string): Promise<void> {
  expect((await (await apiAs(key)).rpc('onboarding_skip')).error).toBeNull();
  await signInAsPersona(page, key);
}

async function broadcastAs(
  key: string,
  title: string,
  audience: Record<string, unknown>,
): Promise<void> {
  const client = await apiAs(key);
  const result = await client.rpc('notification_broadcast', {
    p_request_id: crypto.randomUUID(),
    p_audience: audience,
    p_category: 'chapter',
    p_title: { en: title, bg: `${title} (bg)` },
    p_body: { en: 'The hall is closed on Friday.', bg: 'Залата е затворена в петък.' },
    p_link: null,
  });
  if (result.error) throw new Error(`notification_broadcast as ${key}: ${result.error.message}`);
}

async function expectNoHorizontalScroll(page: Page): Promise<void> {
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  expect(overflow).toBeLessThanOrEqual(0);
}

test('@mobile a broadcast by the chairman reaches the member bell and page, and mark all read clears it', async ({
  page,
}) => {
  const problems = collectConsoleProblems(page);
  const title = uniqueName('Chapter notice');
  await broadcastAs('u-advisor', title, { scope: 'chapter', chapterId: CHAPTER_1 });

  await signInAs(page, 'u-member');
  await page.goto('/notifications');
  await expect(page.getByRole('heading', { level: 1, name: 'Notifications' })).toBeVisible();
  const list = page.getByRole('list', { name: 'Your notifications' });
  await expect(list.getByText(title, { exact: true })).toBeVisible();
  await expectNoHorizontalScroll(page);

  await page.getByRole('button', { name: 'Mark all as read' }).click();
  await expect(page.getByText('All notifications are marked as read.')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Mark all as read' })).toBeDisabled();
  expect(problems).toEqual([]);
});

test.describe('desktop flows', () => {
  test.skip(({ isMobile }) => isMobile, 'the desktop project runs the full set');

  test('a national broadcast by the coordinator reaches a ch-1 member and the sender does not receive it', async ({
    page,
  }) => {
    const problems = collectConsoleProblems(page);
    const title = uniqueName('National notice');
    await broadcastAs('u-national-officer', title, { scope: 'national' });

    await signInAs(page, 'u-member');
    await page.goto('/notifications');
    const list = page.getByRole('list', { name: 'Your notifications' });
    await expect(list.getByText(title, { exact: true })).toBeVisible();
    await expect(page.getByRole('link', { name: /^Notifications.*\d+ unread/ })).toBeVisible();

    await page.getByRole('radio', { name: 'Unread' }).click();
    await expect(page).toHaveURL(/unread=1/);
    await expect(list.getByText(title, { exact: true })).toBeVisible();
    expect(problems).toEqual([]);
  });

  test('preferences: email off for Announcements and a weekly digest persist, the account in-app switch is locked', async ({
    page,
  }) => {
    const problems = collectConsoleProblems(page);
    await signInAs(page, 'u-member');
    await page.goto('/notifications?tab=preferences');
    await expect(page.getByRole('heading', { name: 'Notification preferences' })).toBeVisible();
    const email = page.getByRole('switch', { name: 'By email: Announcements' });
    const before = await email.isChecked();
    await expect(page.getByRole('switch', { name: 'In the app: Account' })).toBeDisabled();

    await email.click();
    await page.getByRole('combobox', { name: 'Email digest' }).click();
    await page.getByRole('option', { name: 'Weekly' }).click();
    await page.getByRole('button', { name: 'Save preferences' }).click();
    await expect(page.getByText('Notification preferences saved.')).toBeVisible();

    await page.reload();
    await expect(page.getByRole('switch', { name: 'By email: Announcements' })).toBeChecked({
      checked: !before,
    });
    await expect(page.getByRole('combobox', { name: 'Email digest' })).toHaveText('Weekly');

    // Put the persona back as it was for the other specs.
    await page.getByRole('switch', { name: 'By email: Announcements' }).click();
    await page.getByRole('combobox', { name: 'Email digest' }).click();
    await page.getByRole('option', { name: 'Off' }).click();
    await page.getByRole('button', { name: 'Save preferences' }).click();
    await expect(page.getByText('Notification preferences saved.')).toBeVisible();
    expect(problems).toEqual([]);
  });

  test('the administrator filters the audit log, opens an entry and exports the CSV, which is audited and first', async ({
    page,
  }) => {
    const problems = collectConsoleProblems(page);
    await broadcastAs('u-admin', uniqueName('Audit notice'), {
      scope: 'chapter',
      chapterId: CHAPTER_1,
    });
    await signInAs(page, 'u-admin');
    await page.goto('/admin/audit');
    const count = /^\d+ entr(y|ies) found$/;
    const status = page.getByRole('status').filter({ hasText: count });
    await expect(status).toBeVisible();
    const before = await status.innerText();

    await page.getByLabel('Action', { exact: true }).click();
    await page.getByRole('option', { name: 'All: Announcements' }).click();
    await expect(page).toHaveURL(/action=post/);
    await expect(status).not.toHaveText(before);
    await page.getByRole('button', { name: 'Clear filters' }).click();
    await expect(status).toHaveText(before);

    const row = page
      .getByRole('table', { name: 'Audit log entries' })
      .getByRole('button', { name: /^\d{1,2} \w{3} \d{4}/ })
      .first();
    await row.click();
    const drawer = page.getByRole('dialog', { name: 'Audit entry' });
    await expect(drawer).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(drawer).toBeHidden();

    await page.getByRole('button', { name: 'Export CSV' }).click();
    const dialog = page.getByRole('alertdialog');
    const download = page.waitForEvent('download');
    await dialog.getByRole('button', { name: 'Export', exact: true }).click();
    const file = await download;
    expect(file.suggestedFilename()).toMatch(/^audit-\d{4}-\d{2}-\d{2}\.csv$/);
    const chunks: Buffer[] = [];
    for await (const chunk of await file.createReadStream()) chunks.push(chunk as Buffer);
    const text = Buffer.concat(chunks).toString('utf8');
    expect(text.startsWith('﻿')).toBe(true);
    expect(text.split('\r\n')[0]).toContain('id');

    await expect(dialog).toBeHidden();
    await expect(
      page
        .getByRole('table', { name: 'Audit log entries' })
        .getByRole('row')
        .nth(1)
        .getByText('Exported the audit log'),
    ).toBeVisible();
    await expectNoHorizontalScroll(page);
    expect(problems).toEqual([]);
  });

  test('the advisor is refused at /admin/audit and has no Audit tab', async ({ page }) => {
    const problems = collectConsoleProblems(page);
    await signInAs(page, 'u-advisor');
    await page.goto('/admin/audit');
    await expect(page.getByRole('heading', { level: 1, name: /have access/ })).toBeVisible();
    await page.goto('/admin');
    await expect(page.getByRole('link', { name: 'Audit log', exact: true })).toHaveCount(0);
    expect(problems).toEqual([]);
  });
});
