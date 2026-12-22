import { readFileSync } from 'node:fs';
import path from 'node:path';

import { expect, test } from '@playwright/test';

import { stackEnv } from '../src/test/stack/env';
import { expectReflow, pressOn } from './support/checks';
import { collectConsoleProblems } from './support/console';
import { uniqueName } from './support/data';
import { persona } from './support/personas';
import { apiAs } from './support/session';
import { newActiveMember, signInAs, signInByEmail } from './support/signupFlow';
import { discardStaleMail, resetFunctionLimits, sinkMessages } from './support/sink';

/**
 * M4b notifications by mail: the officer submits, the advisor publishes on the screen, the worker
 * runs with the cron key; a member reads Bulgarian, a parent English, and a daily-digest member
 * gets one digest.
 */

const CHAPTER_1 = 'c0a00000-0000-4000-8000-000000000001';
// The fake local cron secret of supabase/functions/.env.example.
const CRON_KEY = () =>
  /^CRON_SECRET=(.+)$/m.exec(
    readFileSync(
      path.resolve(import.meta.dirname, '../../../supabase/functions/.env.example'),
      'utf8',
    ),
  )?.[1] ?? '';

/**
 * One run of the worker. The counters are reset first and an immediate run takes few rows: past the
 * day's cap the worker would put the rest off until tomorrow.
 */
async function sendOutbox(body: Record<string, unknown>): Promise<void> {
  const env = stackEnv();
  resetFunctionLimits();
  const response = await fetch(`${env.SUPABASE_URL}/functions/v1/send-outbox`, {
    method: 'POST',
    headers: {
      apikey: env.SUPABASE_ANON_KEY,
      'x-dm-cron-key': CRON_KEY(),
      'content-type': 'application/json',
    },
    body: JSON.stringify(body),
  });
  expect(response.status).toBe(200);
}

const mailsAbout = async (to: string, title: string) =>
  (await sinkMessages({ to, limit: 50 })).filter((m) => m.text.includes(title));

async function submittedPost(title: string): Promise<string> {
  const officer = await apiAs('u-officer');
  const created = await officer.rpc('create_post', {
    p_input: {
      translations: {
        en: { title, summary: 'A short summary.', body: 'The full text of the post.' },
        bg: { title: `${title} (bg)`, summary: 'Кратко резюме.', body: 'Пълният текст.' },
      },
      audience: { scope: 'chapter', chapterIds: [CHAPTER_1], visibility: 'all_members' },
      pinned: false,
      attachments: [],
      relatedIds: [],
      photos: [],
      publicMirror: false,
    },
    p_request_id: crypto.randomUUID(),
  });
  expect(created.error).toBeNull();
  const id = (created.data as { id: string }).id;
  const submitted = await officer.rpc('submit_post', {
    p_id: id,
    p_request_id: crypto.randomUUID(),
  });
  expect(submitted.error).toBeNull();
  return id;
}

test('@mobile a published post is mailed in each language, and as one digest to a digest member', async ({
  page,
  browser,
}) => {
  test.setTimeout(240_000);
  const problems = collectConsoleProblems(page);
  const member = await newActiveMember('M4bMailBg', 'bg');
  const digest = await newActiveMember('M4bDigest', 'en');
  const parent = persona('u-parent').email;

  // The digest member chooses a daily summary on the screen.
  await signInByEmail(page, digest.email);
  await expect(
    page.getByRole('heading', { level: 1, name: /^Good (morning|afternoon|evening), / }),
  ).toBeVisible();
  await page.goto('/notifications?tab=preferences');
  await expect(page.getByText(/Emails go to the address in your profile/)).toBeVisible();
  await page.getByRole('combobox', { name: 'Email digest' }).click();
  await page.getByRole('option', { name: 'Daily' }).click();
  await pressOn(page.getByRole('button', { name: 'Save preferences' }));
  await expect(page.getByText('Notification preferences saved.')).toBeVisible();
  await expectReflow(page);

  discardStaleMail();
  const title = uniqueName('Mailed post');
  const id = await submittedPost(title);
  const context = await browser.newContext();
  const advisor = await context.newPage();
  const advisorProblems = collectConsoleProblems(advisor);
  await signInAs(advisor, 'u-advisor');
  await advisor.goto(`/content/${id}/edit`);
  await pressOn(
    advisor.getByRole('group', { name: 'Actions' }).getByRole('button', { name: 'Publish' }),
  );
  const confirm = advisor.getByRole('alertdialog', { name: 'Publish this post?' });
  await expect(confirm).toBeVisible();
  await pressOn(confirm.getByRole('button', { name: 'Publish' }));
  await expect(advisor.getByText('Post published.')).toBeVisible();
  expect(advisorProblems).toEqual([]);
  await context.close();

  await expect
    .poll(
      async () => {
        await sendOutbox({ mode: 'immediate', limit: 20 });
        return [
          (await mailsAbout(member.email, title)).length,
          (await mailsAbout(parent, title)).length,
        ];
      },
      { timeout: 90_000 },
    )
    .toEqual([1, 1]);
  expect((await mailsAbout(member.email, title))[0]?.text).toContain(`${title} (bg)`);
  expect((await mailsAbout(parent, title))[0]?.text).not.toContain(`${title} (bg)`);
  expect(await mailsAbout(digest.email, title)).toEqual([]);

  await expect
    .poll(
      async () => {
        await sendOutbox({ mode: 'digest', period: 'daily' });
        return (await mailsAbout(digest.email, title)).length;
      },
      { timeout: 90_000 },
    )
    .toBe(1);
  expect(problems).toEqual([]);
});
