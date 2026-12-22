import { expect, test, type Page } from '@playwright/test';

import { stackEnv } from '../src/test/stack/env';
import { expectReflow, openByKeyboard, pressOn } from './support/checks';
import { collectConsoleProblems } from './support/console';
import { apiAs } from './support/session';
import {
  acceptConsents,
  approve,
  fillAccount,
  fillDetails,
  fullName,
  invitationMailLink,
  newApplicant,
  signInAs,
  signInByEmail,
  signupCall,
  signupCodes,
  typeCodes,
  type Applicant,
} from './support/signupFlow';
import { codesFor, resetFunctionLimits, sinkMessages } from './support/sink';

/**
 * M4b invitations with the real `invitation-email` and `signup` functions: the mailed link starts
 * with the app's own origin, the invitee signs up with both codes, and the function mails nothing
 * for a foreign token or a link in the body.
 */

const CHAPTER_1 = 'c0a00000-0000-4000-8000-000000000001';

/** The invitee's way from the mailed link to the confirmed codes. */
async function acceptFrom(page: Page, link: string, a: Applicant) {
  await page.goto(link);
  await expect(
    page.getByRole('heading', { level: 1, name: 'Accept your invitation' }),
  ).toBeVisible();
  await fillDetails(page, a, { invited: true });
  await fillAccount(page, a, { invited: true });
  await acceptConsents(page);
  await expect(
    page.getByRole('heading', { level: 2, name: /Confirm your email and phone/ }),
  ).toBeVisible();
  await expectReflow(page);
  await typeCodes(page, await signupCodes(a));
  await page.getByRole('button', { name: 'Confirm' }).click();
}

async function callFunction(token: string, body: unknown): Promise<number> {
  const env = stackEnv();
  resetFunctionLimits();
  const response = await fetch(`${env.SUPABASE_URL}/functions/v1/invitation-email`, {
    method: 'POST',
    headers: {
      apikey: env.SUPABASE_ANON_KEY,
      authorization: `Bearer ${token}`,
      'content-type': 'application/json',
    },
    body: JSON.stringify(body),
  });
  return response.status;
}

async function invitationAs(key: string, a: Applicant) {
  const client = await apiAs(key);
  const created = await client.rpc('invitation_create', {
    p: {
      email: a.email,
      firstName: a.firstName,
      lastName: a.lastName,
      memberType: 'active',
      chapterId: CHAPTER_1,
      demId: a.demId,
      childDemId: null,
    },
    p_request_id: crypto.randomUUID(),
  });
  expect(created.error).toBeNull();
  const { data } = await client.auth.getSession();
  return {
    invitation: created.data as { id: string; token: string },
    session: data.session?.access_token ?? '',
  };
}

test('@mobile an officer invites, the mail links to the app, the invitee waits for approval', async ({
  page,
  browser,
  baseURL,
}) => {
  test.setTimeout(120_000);
  const problems = collectConsoleProblems(page);
  const a = newApplicant('M4bInvite');
  const calls: string[] = [];
  page.on('request', (request) => {
    const call = /\/(rpc\/invitation_create|functions\/v1\/invitation-email)$/.exec(request.url());
    if (call && request.method() === 'POST') calls.push(call[1] ?? '');
  });

  await signInAs(page, 'u-officer');
  await page.goto('/invitations');
  const dialog = page.getByRole('dialog', { name: 'Invite someone to join' });
  await openByKeyboard(page.getByRole('button', { name: 'Invite someone' }), dialog);
  await dialog.getByLabel('First name').fill(a.firstName);
  await dialog.getByLabel('Last name').fill(a.lastName);
  await dialog.getByLabel('Email').fill(a.email);
  resetFunctionLimits();
  await dialog.getByLabel('Email').press('Enter');
  const ready = page.getByRole('dialog', { name: 'Invitation ready' });
  const token = (await ready.locator('code').innerText()).trim().split('/invite/')[1] ?? '';
  await expectReflow(page);
  await pressOn(ready.getByRole('button', { name: 'Done' }));
  await expect(ready).toBeHidden();

  const link = await invitationMailLink(a.email, token);
  expect(new URL(link).origin).toBe(baseURL);
  expect(calls).toEqual(['rpc/invitation_create', 'functions/v1/invitation-email']);

  const context = await browser.newContext();
  const invitee = await context.newPage();
  const inviteeProblems = collectConsoleProblems(invitee);
  await acceptFrom(invitee, link, a);
  await expect(invitee.getByText('Your account is waiting for verification')).toBeVisible();
  await approve(browser, fullName(a));
  await signInByEmail(invitee, a.email);
  await expect(
    invitee.getByRole('heading', { level: 1, name: `Welcome, ${a.firstName}` }),
  ).toBeVisible();
  expect(inviteeProblems).toEqual([]);
  expect(problems).toEqual([]);
  await context.close();
});

test("@mobile an administrator's invitee is active at once", async ({ page, baseURL }) => {
  test.setTimeout(90_000);
  const problems = collectConsoleProblems(page);
  const a = newApplicant('M4bAdminInvite');
  const { invitation, session } = await invitationAs('u-admin', a);
  expect(
    await callFunction(session, { invitationId: invitation.id, token: invitation.token }),
  ).toBe(200);
  const link = await invitationMailLink(a.email, invitation.token);
  expect(new URL(link).origin).toBe(baseURL);
  await acceptFrom(page, link, a);
  await expect(page.getByText('Your account is ready', { exact: true })).toBeVisible();
  expect(problems).toEqual([]);
});

test.describe('refusals', () => {
  test.skip(({ isMobile }) => isMobile, 'no screen involved');

  test('a foreign token or a link in the body mails nothing', async () => {
    const a = newApplicant('M4bForeign');
    const { invitation, session } = await invitationAs('u-officer', a);
    const body = { invitationId: invitation.id, token: invitation.token };
    expect(await callFunction(session, { ...body, token: 'f'.repeat(64) })).toBe(403);
    expect(await callFunction(session, { ...body, link: 'https://evil.example.org' })).toBe(422);
    expect(await sinkMessages({ to: a.email })).toEqual([]);
  });

  test("a form email that is not the invitation's gets nothing; the codes go to the invited address", async () => {
    const a = newApplicant('M4bOtherEmail');
    const other = `other-${a.email}`;
    const { invitation } = await invitationAs('u-officer', a);
    const options = (await (await apiAs('u-officer')).rpc('signup_options')).data as {
      consentVersions: unknown;
    };
    const started = await signupCall({
      action: 'start',
      input: {
        memberType: 'active',
        firstName: a.firstName,
        lastName: a.lastName,
        email: other,
        phone: a.phone,
        birthDate: a.birthDate,
        chapterId: CHAPTER_1,
        demId: a.demId,
        childDemId: null,
        password: 'Strong!Pass2026',
        consents: { privacy: true, terms: true, photo: false },
        consentVersions: options.consentVersions,
        invitationToken: invitation.token,
      },
    });
    expect(started.status).toBe(200);
    expect(await codesFor(a.email)).toMatch(/^\d{6}$/);
    expect(await sinkMessages({ to: other })).toEqual([]);
  });
});
