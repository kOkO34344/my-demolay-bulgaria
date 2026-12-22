import { readFileSync } from 'node:fs';
import path from 'node:path';

import { expect, test, type Browser, type Page } from '@playwright/test';

import { collectConsoleProblems } from './support/console';
import { createUpcomingEvent, uniqueName } from './support/data';
import { apiAs, signInAs as signInAsPersona } from './support/session';

/**
 * M4a.13 cross-flow against the local stack: one story across the screens of several milestones. `u-officer` invites
 * a new member; `u-advisor` creates and publishes an event; the officer writes a post with a photo and the chairman
 * publishes it; a member of the chapter answers the event, reads the post with its photo, opens a notification and
 * changes the profile bio; `u-admin` finds the audit rows of the whole story and exports them.
 *
 * Two parts of the brief's story wait for the accounts item (M4a.11): the invitee signing up through the link and
 * the signup fake, and the approval in the verification queue. Until its adapters are merged the invitation is made
 * through the RPC, the member of the story is the fixture `u-member`, and the leg that needs the signup screens is
 * skipped with the reason below.
 */

const PHOTO = path.resolve(import.meta.dirname, 'fixtures/post-photo.png');
const CHAPTER_1 = 'c0a00000-0000-4000-8000-000000000001';

const accountsMerged = !/new NotImplementedError\(/.test(
  readFileSync(
    path.resolve(import.meta.dirname, '../src/data/supabase/repositories/signupRepository.ts'),
    'utf8',
  ),
);

async function newPage(browser: Browser, key: string): Promise<Page> {
  const context = await browser.newContext({ locale: 'en-GB', timezoneId: 'Europe/Sofia' });
  const page = await context.newPage();
  // A member who has not answered the onboarding questions is sent there first.
  expect((await (await apiAs(key)).rpc('onboarding_skip')).error).toBeNull();
  await signInAsPersona(page, key);
  return page;
}

async function expectNoHorizontalScroll(page: Page): Promise<void> {
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  expect(overflow).toBeLessThanOrEqual(0);
}

async function actionsOf(key: string, entityType: string, entityId: string): Promise<string[]> {
  const client = await apiAs(key);
  const result = await client.rpc('audit_for_entity', {
    p_entity_type: entityType,
    p_entity_id: entityId,
  });
  if (result.error) throw new Error(`audit_for_entity as ${key}: ${result.error.message}`);
  return (result.data as Array<{ action: string }>).map((entry) => entry.action);
}

test.describe('the whole story', () => {
  test.skip(({ isMobile }) => isMobile, 'the desktop project runs the whole story');

  test('invitation, event, post with photo, member day and the audit export', async ({
    browser,
  }) => {
    test.setTimeout(120_000);
    const title = uniqueName('Story post');
    const eventTitle = uniqueName('Story event');

    // 1. The secretary invites a new member (not pre-approved: the secretary lacks account.verify).
    const invitation = await (
      await apiAs('u-officer')
    ).rpc('invitation_create', {
      p: {
        email: `${uniqueName('story').replace(/\W+/g, '-').toLowerCase()}@example.org`,
        firstName: 'Story',
        lastName: 'Invitee',
        memberType: 'active',
        chapterId: CHAPTER_1,
        demId: null,
        childDemId: null,
      },
      p_request_id: crypto.randomUUID(),
    });
    expect(invitation.error, invitation.error?.message).toBeNull();
    const invitationId = String((invitation.data as { id: string }).id);

    // 2. The chairman creates and publishes an event.
    const event = await createUpcomingEvent('u-advisor', { title: eventTitle });
    const eventId = String(event.id);

    // 3. The secretary writes a post with a photo and submits it; the chairman publishes it.
    const officer = await newPage(browser, 'u-officer');
    const officerProblems = collectConsoleProblems(officer);
    await officer.goto('/content/new');
    await officer.getByRole('textbox', { name: /^Title/ }).fill(title);
    await officer.getByRole('textbox', { name: /^Summary/ }).fill('A short summary.');
    await officer.getByRole('textbox', { name: /^Body/ }).fill('The full text of the post.');
    await officer.getByRole('tab', { name: /^Bulgarian/ }).click();
    await officer.getByRole('textbox', { name: /^Title/ }).fill(`${title} (bg)`);
    await officer.getByRole('textbox', { name: /^Summary/ }).fill('Кратко резюме.');
    await officer.getByRole('textbox', { name: /^Body/ }).fill('Пълният текст на публикацията.');
    await officer.getByTestId('photo-input').setInputFiles(PHOTO);
    await officer.getByRole('textbox', { name: 'Photo 1: description in English' }).fill('A story');
    await officer
      .getByRole('textbox', { name: 'Photo 1: description in Bulgarian' })
      .fill('Една история');
    const actions = officer.getByRole('group', { name: 'Actions' });
    await actions.getByRole('button', { name: 'Save draft' }).click();
    await expect(officer.getByText('Draft saved.')).toBeVisible();
    const postId = /\/content\/([0-9a-f-]{36})\/edit/.exec(officer.url())?.[1];
    expect(postId).toBeTruthy();
    await actions.getByRole('button', { name: 'Submit for review' }).click();
    await expect(officer.getByText('Post submitted for review.')).toBeVisible();
    expect(officerProblems).toEqual([]);
    await officer.context().close();

    const published = await (
      await apiAs('u-advisor')
    ).rpc('publish_post', { p_id: postId, p_request_id: crypto.randomUUID() });
    expect(published.error, published.error?.message).toBeNull();
    const notice = await (
      await apiAs('u-advisor')
    ).rpc('notification_broadcast', {
      p_request_id: crypto.randomUUID(),
      p_audience: { scope: 'chapter', chapterId: CHAPTER_1 },
      p_category: 'chapter',
      p_title: { en: title, bg: `${title} (bg)` },
      p_body: { en: 'Read the new post.', bg: 'Прочетете новата публикация.' },
      p_link: null,
    });
    expect(notice.error, notice.error?.message).toBeNull();

    // 4. The member's day: answer the event, read the post with its photo, open the notification, change the bio.
    const member = await newPage(browser, 'u-member');
    const problems = collectConsoleProblems(member);
    await member.goto(`/events/${eventId}`);
    await member.getByRole('button', { name: 'Going', exact: true }).click();
    await expect(member.getByText('Reply saved: Going').first()).toBeVisible();

    await member.goto('/news');
    const card = member.getByRole('article').filter({ hasText: title });
    await card.getByRole('link', { name: title }).click();
    await expect(member.getByRole('heading', { level: 1, name: title })).toBeVisible();
    const photo = member.getByRole('img', { name: 'A story' }).first();
    await expect(photo).toBeVisible();
    await expect
      .poll(() => photo.evaluate((el: HTMLImageElement) => el.naturalWidth))
      .toBeGreaterThan(0);

    await member.goto('/notifications');
    const list = member.getByRole('list', { name: 'Your notifications' });
    await expect(list.getByText(title, { exact: true })).toBeVisible();
    await member.getByRole('button', { name: 'Mark all as read' }).click();
    await expect(member.getByText('All notifications are marked as read.')).toBeVisible();

    await member.goto('/profile');
    await expect(member.getByRole('heading', { level: 1, name: 'Profile' })).toBeVisible();
    const personal = member.locator('#personal');
    await personal.getByLabel('About me').fill('Story bio.');
    await personal.getByRole('button', { name: 'Save changes' }).click();
    await expect(member.getByText('Your profile was saved.')).toBeVisible();
    await member.reload();
    await expect(member.locator('#personal').getByLabel('About me')).toHaveValue('Story bio.');
    await member.locator('#personal').getByLabel('About me').fill('');
    await member.locator('#personal').getByRole('button', { name: 'Save changes' }).click();
    await expect(member.getByText('Your profile was saved.')).toBeVisible();
    expect(problems).toEqual([]);
    await member.context().close();

    // 5. The administrator finds the audit rows of the story (the reply is not audited) and exports them.
    expect(await actionsOf('u-admin', 'invitation', invitationId)).toContain('invitation.created');
    expect(await actionsOf('u-admin', 'event', eventId)).toEqual(
      expect.arrayContaining(['event.created', 'event.published']),
    );
    expect(await actionsOf('u-admin', 'event', eventId)).not.toContain('event.rsvp');
    expect(await actionsOf('u-admin', 'announcement', String(postId))).toEqual(
      expect.arrayContaining(['post.created', 'post.submitted', 'post.published']),
    );

    const admin = await newPage(browser, 'u-admin');
    const adminProblems = collectConsoleProblems(admin);
    await admin.goto('/admin/audit');
    await expect(
      admin.getByRole('status').filter({ hasText: /^\d+ entr(y|ies) found$/ }),
    ).toBeVisible();
    await admin.getByRole('button', { name: 'Export CSV' }).click();
    const dialog = admin.getByRole('alertdialog');
    const download = admin.waitForEvent('download');
    await dialog.getByRole('button', { name: 'Export', exact: true }).click();
    const file = await download;
    const chunks: Buffer[] = [];
    for await (const chunk of await file.createReadStream()) chunks.push(chunk as Buffer);
    const text = Buffer.concat(chunks).toString('utf8');
    expect(text).toContain('invitation.created');
    expect(text).toContain('event.published');
    expect(text).toContain('post.published');
    await expect(
      admin
        .getByRole('table', { name: 'Audit log entries' })
        .getByRole('row')
        .nth(1)
        .getByText('Exported the audit log'),
    ).toBeVisible();
    expect(adminProblems).toEqual([]);
    await admin.context().close();
  });

  test('an invitee signs up through the link and the signup fake, and the administrator approves', async () => {
    test.skip(
      !accountsMerged,
      'waits for M4a.11 (signup, invitation and verification adapters, and the signup fake)',
    );
    // Filled in with the accounts merge: invite as u-officer in the UI, open the link, sign up through the fake,
    // approve as u-admin in the verification queue, sign in by email and finish onboarding.
    test.fixme(true, 'the accounts screens and fakes are not in this branch yet');
  });
});

test('@mobile a member answers an event and reads the notification without sideways scrolling', async ({
  page,
}) => {
  const problems = collectConsoleProblems(page);
  const event = await createUpcomingEvent('u-advisor');
  const eventId = String(event.id);
  const title = uniqueName('Mobile notice');
  const notice = await (
    await apiAs('u-advisor')
  ).rpc('notification_broadcast', {
    p_request_id: crypto.randomUUID(),
    p_audience: { scope: 'chapter', chapterId: CHAPTER_1 },
    p_category: 'chapter',
    p_title: { en: title, bg: `${title} (bg)` },
    p_body: { en: 'See you there.', bg: 'До скоро.' },
    p_link: null,
  });
  expect(notice.error, notice.error?.message).toBeNull();
  expect((await (await apiAs('u-member')).rpc('onboarding_skip')).error).toBeNull();
  await signInAsPersona(page, 'u-member');

  await page.goto(`/events/${eventId}`);
  await page.getByRole('button', { name: 'Going', exact: true }).click();
  await expect(page.getByText('Reply saved: Going').first()).toBeVisible();
  await expectNoHorizontalScroll(page);

  await page.goto('/notifications');
  await expect(
    page.getByRole('list', { name: 'Your notifications' }).getByText(title, { exact: true }),
  ).toBeVisible();
  await expectNoHorizontalScroll(page);
  expect(problems).toEqual([]);
});
