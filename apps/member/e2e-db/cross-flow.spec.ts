import path from 'node:path';

import { expect, test, type Browser, type Page } from '@playwright/test';

import { AUTH_STORAGE_KEY } from '../src/data/supabase/constants';
import { collectConsoleProblems } from './support/console';
import { createUpcomingEvent, uniqueName } from './support/data';
import { installInvitationEmailFake } from './support/fakes/invitationEmail';
import { createSignupFake } from './support/fakes/signup';
import { apiAs, signInAs as signInAsPersona } from './support/session';
import {
  acceptConsents,
  applicantContext,
  approve,
  fillAccount,
  fillDetails,
  fullName,
  inviteInBrowser,
  latestSignup,
  newApplicant,
  signInByEmail,
  typeCodes,
} from './support/signupFlow';

/**
 * M4a.13 cross-flow against the local stack: one story across the screens of several milestones. `u-officer` invites
 * a new member; `u-advisor` creates and publishes an event; the officer writes a post with a photo and the chairman
 * publishes it; a member of the chapter answers the event, reads the post with its photo, opens a notification and
 * changes the profile bio; `u-admin` finds the audit rows of the whole story and exports them.
 *
 * The second story follows the person who was invited: they sign up through the link (with the test-side `signup`
 * function), an administrator approves them, and as a new member they answer an event and read a post.
 */

const PHOTO = path.resolve(import.meta.dirname, 'fixtures/post-photo.png');
const CHAPTER_1 = 'c0a00000-0000-4000-8000-000000000001';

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
      await apiAs('u-national-officer')
    ).rpc('notification_broadcast', {
      p_request_id: crypto.randomUUID(),
      p_audience: { scope: 'chapter', chapterId: CHAPTER_1 },
      p_category: 'chapter',
      p_title: { en: title, bg: `${title} (bg)` },
      p_body: { en: 'Read the new post.', bg: 'Прочетете новата публикация.' },
      p_link: null,
    });
    expect(notice.error, notice.error?.message).toBeNull();

    // The notice comes from the National Coordinator: a sender may broadcast five times an hour, and
    // the notifications integration test uses up the quota of the Master Councillor (u-s01).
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

  test('an invitee signs up through the link, is approved, answers an event and reads a post', async ({
    page,
    browser,
  }) => {
    test.setTimeout(150_000);
    const problems = collectConsoleProblems(page);
    const applicant = newApplicant('Invitee');
    const event = await createUpcomingEvent('u-advisor', { title: uniqueName('Welcome event') });
    const title = uniqueName('Welcome post');
    const advisor = await apiAs('u-advisor');
    const post = await advisor.rpc('create_post', {
      p_input: {
        audience: { scope: 'chapter', chapterIds: [CHAPTER_1], visibility: 'all_members' },
        translations: {
          en: { title, summary: 'A short summary.', body: 'Welcome to the chapter.' },
          bg: {
            title: `${title} (bg)`,
            summary: 'Кратко резюме.',
            body: 'Добре дошли в обителта.',
          },
        },
        attachments: [],
        relatedIds: [],
        photos: [],
        pinned: false,
        publicMirror: false,
      },
      p_request_id: crypto.randomUUID(),
    });
    expect(post.error, post.error?.message).toBeNull();
    const published = await advisor.rpc('publish_post', {
      p_id: (post.data as { id: string }).id,
      p_request_id: crypto.randomUUID(),
    });
    expect(published.error, published.error?.message).toBeNull();

    // 1. The secretary invites in the browser.
    await installInvitationEmailFake(page.context());
    expect((await (await apiAs('u-officer')).rpc('onboarding_skip')).error).toBeNull();
    await signInAsPersona(page, 'u-officer');
    const { link } = await inviteInBrowser(page, applicant);

    // 2. The invitee signs up through the link and confirms both codes.
    const fake = createSignupFake();
    const context = await applicantContext(browser, fake);
    const invitee = await context.newPage();
    const inviteeProblems = collectConsoleProblems(invitee);
    await invitee.goto(new URL(new URL(link).pathname, page.url()).toString());
    await fillDetails(invitee, applicant, { invited: true });
    await fillAccount(invitee, applicant, { invited: true });
    await acceptConsents(invitee);
    await expect(
      invitee.getByRole('heading', { level: 2, name: /Confirm your email and phone/ }),
    ).toBeVisible();
    await typeCodes(invitee, latestSignup(fake));
    await invitee.getByRole('button', { name: 'Confirm' }).click();
    await expect(invitee.getByText('Your account is waiting for verification')).toBeVisible();

    // 3. The administrator approves; the new member signs in by email and leaves the questions for later.
    await approve(browser, fullName(applicant));
    await signInByEmail(invitee, applicant.email);
    await expect(
      invitee.getByRole('heading', { level: 1, name: `Welcome, ${applicant.firstName}` }),
    ).toBeVisible();
    await invitee.getByRole('button', { name: 'Later' }).click();
    await expect(
      invitee.getByRole('heading', { level: 1, name: /^Good (morning|afternoon|evening), / }),
    ).toBeVisible();

    // 4. The first day: answer the event, read the post.
    await invitee.goto(`/events/${String(event.id)}`);
    await invitee.getByRole('button', { name: 'Going', exact: true }).click();
    await expect(invitee.getByText('Reply saved: Going').first()).toBeVisible();
    await invitee.goto('/news');
    await invitee
      .getByRole('article')
      .filter({ hasText: title })
      .getByRole('link', { name: title })
      .click();
    await expect(invitee.getByRole('heading', { level: 1, name: title })).toBeVisible();
    await expect(invitee.getByText('Welcome to the chapter.')).toBeVisible();
    const memberId = await invitee.evaluate((key) => {
      const stored = window.sessionStorage.getItem(key) ?? '{}';
      return String((JSON.parse(stored) as { user?: { id?: string } }).user?.id);
    }, AUTH_STORAGE_KEY);
    expect(problems).toEqual([]);
    expect(inviteeProblems).toEqual([]);
    await context.close();

    // 5. The audit log holds each step: the invitation, the signup and the approval.
    const listed = await (
      await apiAs('u-officer')
    ).rpc('invitation_list', { p_query: { status: 'accepted', limit: 100 } });
    expect(listed.error, listed.error?.message).toBeNull();
    const { items } = listed.data as { items: Array<{ id: string; email: string }> };
    const invitation = items.find((row) => row.email === applicant.email);
    expect(invitation).toBeDefined();
    expect(await actionsOf('u-admin', 'invitation', String(invitation?.id))).toEqual(
      expect.arrayContaining(['invitation.created', 'invitation.accepted']),
    );
    expect(await actionsOf('u-admin', 'member', memberId)).toEqual(
      expect.arrayContaining(['account.signup_submitted', 'account.approved']),
    );
  });
});

test('@mobile a member answers an event and opens the notifications without sideways scrolling', async ({
  page,
}) => {
  const problems = collectConsoleProblems(page);
  const event = await createUpcomingEvent('u-advisor');
  const eventId = String(event.id);
  expect((await (await apiAs('u-member')).rpc('onboarding_skip')).error).toBeNull();
  await signInAsPersona(page, 'u-member');

  await page.goto(`/events/${eventId}`);
  await page.getByRole('button', { name: 'Going', exact: true }).click();
  await expect(page.getByText('Reply saved: Going').first()).toBeVisible();
  await expectNoHorizontalScroll(page);

  // A broadcast per run would meet the hourly cap of the sender, so the page is checked without a new notice.
  await page.goto('/notifications');
  await expect(page.getByRole('heading', { level: 1, name: 'Notifications' })).toBeVisible();
  await expectNoHorizontalScroll(page);
  expect(problems).toEqual([]);
});
