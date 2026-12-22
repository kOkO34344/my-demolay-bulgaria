import {
  expect,
  test,
  type Browser,
  type BrowserContext,
  type Locator,
  type Page,
} from '@playwright/test';

import { collectConsoleProblems } from './support/console';
import { uniqueName } from './support/data';
import { installFunctionFake } from './support/functions';
import {
  installInvitationEmailFake,
  type InvitationEmailFake,
} from './support/fakes/invitationEmail';
import {
  createSignupFake,
  freshSignupPhone,
  installSignupFake,
  type SignupFake,
} from './support/fakes/signup';
import { apiAs, signInAs as signInAsPersona } from './support/session';

/**
 * M4a.11 accounts against the local stack: an officer invites, a new person signs up through the
 * link with the test-side `signup` function, a verifier approves, the new member signs in by email
 * and answers the onboarding questions; resend and revoke; wrong codes, the fifth wrong code and
 * the resend cooldown; the invitation preview and signup keep logic bugs 1 and 8 closed in the
 * browser; the verification queue is for `account.verify` holders only; signup without the function
 * says "not connected yet"; audience insights show nothing for a small group.
 *
 * Ids are UUIDs, nothing types a mock id. Names, emails, DeM IDs and phones are unique per run.
 */

const PASSWORD = 'Strong!Pass2026';
const FORBIDDEN_HEADING = "You don't have access to this page";
const CH1 = 'c0a00000-0000-4000-8000-000000000001';

/** Console noise that is not an app error: the gateway's 404 for a function that is not deployed. */
const NOT_DEPLOYED = /404|Failed to load resource/;

async function skipOnboarding(key: string): Promise<void> {
  expect((await (await apiAs(key)).rpc('onboarding_skip')).error).toBeNull();
}

async function signInAs(page: Page, key: string): Promise<void> {
  await skipOnboarding(key);
  await signInAsPersona(page, key);
}

interface Applicant {
  firstName: string;
  lastName: string;
  email: string;
  phone: string;
  demId: string;
  birthDate: string;
}

function newApplicant(label = 'Signup'): Applicant {
  const lastName = uniqueName(label);
  const slug = lastName.toLowerCase().replace(/[^a-z0-9]+/g, '-');
  return {
    firstName: 'Mila',
    lastName,
    email: `${slug}@example.org`,
    phone: freshSignupPhone(),
    demId: `DEM-E2E-${slug.slice(-14).replace(/^-+/, '').toUpperCase()}`,
    birthDate: `${new Date().getUTCFullYear() - 16}-03-20`,
  };
}

const fullName = (a: Applicant) => `${a.firstName} ${a.lastName}`;

const noHorizontalScroll = (page: Page) =>
  page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth);

/** A browser context with no session, the `signup` function faked (the invitee or applicant). */
async function applicantContext(browser: Browser, fake: SignupFake): Promise<BrowserContext> {
  const context = await browser.newContext();
  await installSignupFake(context, fake);
  return context;
}

async function fillDetails(page: Page, a: Applicant, { invited }: { invited: boolean }) {
  if (!invited) {
    await page.getByRole('radio', { name: /Active member/ }).click();
  }
  await page.getByLabel('First name').fill(a.firstName);
  await page.getByLabel('Last name').fill(a.lastName);
  await page.getByLabel(/Date of birth/).fill(a.birthDate);
  if (!invited) {
    await page.getByRole('combobox', { name: 'Chapter' }).click();
    await page.getByRole('option').first().click();
  }
  await page.getByLabel('DeM ID', { exact: true }).fill(a.demId);
  await page.getByRole('button', { name: 'Continue' }).click();
}

async function fillAccount(page: Page, a: Applicant, { invited }: { invited: boolean }) {
  if (!invited) await page.getByLabel('Email', { exact: true }).fill(a.email);
  await page.getByLabel('Phone').fill(a.phone);
  await page.getByLabel('Password', { exact: true }).fill(PASSWORD);
  await page.getByLabel('Confirm password').fill(PASSWORD);
  await page.getByRole('button', { name: 'Continue' }).click();
}

async function acceptConsents(page: Page) {
  await page.getByRole('checkbox', { name: /privacy notice/ }).check();
  await page.getByRole('checkbox', { name: /terms of use/ }).check();
  await page.getByRole('button', { name: 'Create account' }).click();
}

/** Details, account, consents: ends on the code entry step. */
async function signUpToCodes(page: Page, a: Applicant, { invited }: { invited: boolean }) {
  await fillDetails(page, a, { invited });
  await fillAccount(page, a, { invited });
  await acceptConsents(page);
  await expect(
    page.getByRole('heading', { level: 2, name: /Confirm your email and phone/ }),
  ).toBeVisible();
}

/** Replaces the six digits of a code input (select-all differs between platforms, so delete by key). */
async function retype(input: Locator, code: string) {
  await input.click();
  await input.press('End');
  for (let i = 0; i < 6; i += 1) await input.press('Backspace');
  await input.pressSequentially(code);
}

async function typeCodes(page: Page, codes: { emailCode: string; phoneCode: string }) {
  const [email, phone] = [page.getByRole('textbox').nth(0), page.getByRole('textbox').nth(1)];
  await email.click();
  await email.pressSequentially(codes.emailCode);
  await phone.click();
  await phone.pressSequentially(codes.phoneCode);
}

function latestSignup(fake: SignupFake) {
  const ids = fake.signupIds();
  const id = ids[ids.length - 1];
  if (!id) throw new Error('the fake started no signup');
  return { id, ...fake.codesFor(id) };
}

/** The verification queue as `u-admin`: approve the applicant by name. */
async function approve(browser: Browser, name: string): Promise<void> {
  const context = await browser.newContext();
  try {
    const page = await context.newPage();
    await signInAs(page, 'u-admin');
    await page.goto('/verification');
    await page.getByRole('button', { name: `Review ${name}` }).click();
    const drawer = page.getByRole('dialog', { name });
    await drawer.getByRole('button', { name: 'Approve' }).click();
    await page.getByRole('alertdialog').getByRole('button', { name: 'Approve' }).click();
    await expect(page.getByText(`${name} approved.`)).toBeVisible();
  } finally {
    await context.close();
  }
}

async function signInByEmail(page: Page, email: string, password = PASSWORD) {
  await page.goto('/login');
  await page.getByLabel('Email address').fill(email);
  await page.getByLabel('Password', { exact: true }).fill(password);
  await page.getByRole('button', { name: 'Sign in' }).click();
}

/** The invitation as the browser creates it: the officer's form, then the link shown once. */
async function inviteInBrowser(page: Page, a: Applicant): Promise<{ link: string; token: string }> {
  await page.goto('/invitations');
  await page.getByRole('button', { name: 'Invite someone' }).click();
  const dialog = page.getByRole('dialog', { name: 'Invite someone to join' });
  await dialog.getByLabel('First name').fill(a.firstName);
  await dialog.getByLabel('Last name').fill(a.lastName);
  await dialog.getByLabel('Email').fill(a.email);
  await dialog.getByRole('button', { name: 'Send invitation' }).click();
  const ready = page.getByRole('dialog', { name: 'Invitation ready' });
  const link = (await ready.locator('code').innerText()).trim();
  const token = link.split('/invite/')[1] ?? '';
  expect(token).toMatch(/^[0-9a-f]{32,}$/);
  await ready.getByRole('button', { name: 'Done' }).click();
  return { link, token };
}

test.describe('invitations and the signup through the link', () => {
  test.skip(({ isMobile }) => isMobile, 'desktop');

  test('an officer invites, the invitee signs up with both codes, a verifier approves, the member signs in and answers the questions', async ({
    page,
    browser,
  }) => {
    test.setTimeout(120_000);
    const problems = collectConsoleProblems(page);
    const a = newApplicant();
    const emailFake: InvitationEmailFake = await installInvitationEmailFake(page.context());
    const mailRequests: unknown[] = [];
    page.on('request', (request) => {
      if (request.url().includes('/functions/v1/invitation-email')) {
        mailRequests.push(JSON.parse(request.postData() ?? 'null'));
      }
    });
    await signInAs(page, 'u-officer');

    // 1. The officer invites. The link is shown once; the function is asked to mail it.
    const { link, token } = await inviteInBrowser(page, a);
    await expect.poll(() => emailFake.mailed().length).toBe(1);
    expect(emailFake.mailed()[0]).toMatchObject({ to: a.email });
    expect(emailFake.mailed()[0]?.link.endsWith(`/invite/${token}`)).toBe(true);
    // The browser sent the id and the token, never a link.
    expect(Object.keys(mailRequests[0] as object).sort()).toEqual(['invitationId', 'token']);

    // 2. The list never shows a link, only "Send again".
    const card = page
      .getByRole('heading', { level: 2, name: fullName(a) })
      .locator('xpath=ancestor::article');
    await expect(card.getByRole('button', { name: /Copy link/ })).toHaveCount(0);
    await expect(card.getByRole('button', { name: /^Send again/ })).toBeVisible();

    // 3. The invitee follows the link: the token leaves the address bar, nothing is prefilled.
    const fake = createSignupFake();
    const context = await applicantContext(browser, fake);
    const invitee = await context.newPage();
    const inviteeProblems = collectConsoleProblems(invitee);
    await invitee.goto(new URL(new URL(link).pathname, page.url()).toString());
    await expect(
      invitee.getByRole('heading', { level: 1, name: 'Accept your invitation' }),
    ).toBeVisible();
    await expect(invitee).toHaveURL(/\/signup$/);
    expect(invitee.url()).not.toContain(token);
    await expect(invitee.getByLabel('First name')).toHaveValue('');
    await expect(invitee.getByLabel('DeM ID', { exact: true })).toHaveValue('');
    await expect(invitee.getByText(/open the link from your email again/)).toBeVisible();

    await fillDetails(invitee, a, { invited: true });
    await expect(invitee.getByText(/^[a-z]\*\*\*@example\.org$/)).toBeVisible();
    await expect(invitee.getByLabel('Email', { exact: true })).toHaveCount(0);
    await fillAccount(invitee, a, { invited: true });
    await acceptConsents(invitee);
    await expect(
      invitee.getByRole('heading', { level: 2, name: /Confirm your email and phone/ }),
    ).toBeVisible();
    await expect(invitee.getByText('Codes sent')).toBeVisible();
    // No code is on the page: the member reads them in the email and the SMS.
    await expect(invitee.getByText('Simulated codes')).toHaveCount(0);

    // 4. A wrong SMS code is a field error; the right codes finish.
    const codes = latestSignup(fake);
    const wrongPhone = codes.phoneCode === '000000' ? '111111' : '000000';
    await typeCodes(invitee, { emailCode: codes.emailCode, phoneCode: wrongPhone });
    await invitee.getByRole('button', { name: 'Confirm' }).click();
    await expect(invitee.getByText('This code is not correct.')).toBeVisible();
    await retype(invitee.getByRole('textbox').nth(1), codes.phoneCode);
    await invitee.getByRole('button', { name: 'Confirm' }).click();
    await expect(invitee.getByText('Your account is waiting for verification')).toBeVisible();
    await expect(invitee.getByText(/sign in with your email address/i)).toBeVisible();

    // 5. A secretary has no account.verify: the invitee waits in the queue, and an administrator approves.
    await approve(browser, fullName(a));

    // 6. The new member signs in by email with the typed password and answers the questions.
    await signInByEmail(invitee, a.email);
    await expect(
      invitee.getByRole('heading', { level: 1, name: `Welcome, ${a.firstName}` }),
    ).toBeVisible();
    await invitee.getByRole('checkbox', { name: 'Sports' }).check();
    await invitee.getByRole('checkbox', { name: 'Saturdays' }).check();
    await invitee.getByRole('button', { name: 'Save answers' }).click();
    await expect(invitee.getByText('Thanks, your answers are saved.')).toBeVisible();

    expect(problems).toEqual([]);
    expect(inviteeProblems.filter((p) => !/40\d|Failed to load resource/.test(p))).toEqual([]);
    await context.close();
  });

  test('send again gives a new link that replaces the old one; revoke ends the invitation', async ({
    page,
    browser,
  }) => {
    const problems = collectConsoleProblems(page);
    const a = newApplicant('Resend');
    await installInvitationEmailFake(page.context());
    await signInAs(page, 'u-officer');
    const { token } = await inviteInBrowser(page, a);

    const card = page
      .getByRole('heading', { level: 2, name: fullName(a) })
      .locator('xpath=ancestor::article');
    await card.getByRole('button', { name: /^Send again/ }).click();
    await page.getByRole('alertdialog').getByRole('button', { name: 'Send again' }).click();
    const renewed = page.getByRole('dialog', { name: 'New link ready' });
    const newLink = (await renewed.locator('code').innerText()).trim();
    expect(newLink).not.toContain(token);
    await expect(renewed.getByText(/old link/).first()).toBeVisible();
    await renewed.getByRole('button', { name: 'Done' }).click();

    const stranger = await browser.newContext();
    const visitor = await stranger.newPage();
    await visitor.goto(`/invite/${token}`);
    await expect(visitor.getByText("This invitation link doesn't work")).toBeVisible();
    await visitor.goto(new URL(new URL(newLink).pathname, page.url()).toString());
    await expect(
      visitor.getByRole('heading', { level: 1, name: 'Accept your invitation' }),
    ).toBeVisible();
    await stranger.close();

    await card.getByRole('button', { name: /^Revoke the invitation/ }).click();
    await page.getByRole('alertdialog').getByRole('button', { name: 'Revoke' }).click();
    await expect(page.getByText(`Invitation for ${fullName(a)} revoked.`)).toBeVisible();
    expect(problems).toEqual([]);
  });

  test('typed foreign email and DeM IDs change nothing, and the preview has no field about the invitee (logic bugs 1 and 8)', async ({
    browser,
  }) => {
    test.setTimeout(90_000);
    const a = newApplicant('Bug1');
    // A pre-approved invitation: an administrator invites with a DeM ID.
    const admin = await apiAs('u-admin');
    const created = await admin.rpc('invitation_create', {
      p: {
        email: a.email,
        firstName: a.firstName,
        lastName: a.lastName,
        memberType: 'active',
        chapterId: CH1,
        demId: a.demId,
        childDemId: null,
      },
      p_request_id: crypto.randomUUID(),
    });
    expect(created.error).toBeNull();
    const token = (created.data as { token: string }).token;

    const fake = createSignupFake();
    const context = await applicantContext(browser, fake);
    const invitee = await context.newPage();
    const problems = collectConsoleProblems(invitee);
    const previewResponse = invitee.waitForResponse((r) =>
      r.url().includes('/rpc/invitation_preview'),
    );
    await invitee.goto(`/invite/${token}`);
    const preview = (await (await previewResponse).json()) as Record<string, unknown>;
    expect(Object.keys(preview).sort()).toEqual([
      'chapterName',
      'emailHint',
      'expiresAt',
      'inviterName',
      'memberType',
      'valid',
    ]);
    // Nothing about the invitee is in the page.
    await expect(invitee.getByLabel('First name')).toBeVisible();
    const html = await invitee.content();
    for (const secret of [a.demId, a.firstName, a.lastName, a.email]) {
      expect(html).not.toContain(secret);
    }

    // The invitee types a DeM ID of someone else.
    await fillDetails(invitee, { ...a, demId: 'DEM-FOREIGN-9' }, { invited: true });
    await fillAccount(invitee, a, { invited: true });
    await acceptConsents(invitee);
    await expect(
      invitee.getByRole('heading', { level: 2, name: /Confirm your email and phone/ }),
    ).toBeVisible();
    const codes = latestSignup(fake);
    await typeCodes(invitee, codes);
    await invitee.getByRole('button', { name: 'Confirm' }).click();
    // The inviter may approve accounts, so the account opens at once.
    await expect(invitee.getByText('Your account is ready', { exact: true })).toBeVisible();

    await signInByEmail(invitee, a.email);
    await expect(
      invitee.getByRole('heading', { level: 1, name: `Welcome, ${a.firstName}` }),
    ).toBeVisible();
    await invitee.getByRole('button', { name: 'Later' }).click();
    await expect(
      invitee.getByRole('heading', { level: 1, name: /^Good (morning|afternoon|evening), / }),
    ).toBeVisible();
    await invitee.goto('/profile');
    await expect(invitee.getByText(a.demId)).toBeVisible();
    await expect(invitee.getByText('DEM-FOREIGN-9')).toHaveCount(0);
    expect(problems.filter((p) => !/40\d|Failed to load resource/.test(p))).toEqual([]);
    await context.close();
  });
});

test.describe('the code step', () => {
  test.skip(({ isMobile }) => isMobile, 'desktop');

  test('five wrong codes end the signup; a resend within a minute is refused', async ({
    browser,
  }) => {
    const fake = createSignupFake();
    const context = await applicantContext(browser, fake);
    const page = await context.newPage();
    const problems = collectConsoleProblems(page);
    await page.goto('/signup');
    const a = newApplicant('Wrong');
    await signUpToCodes(page, a, { invited: false });

    // A resend straight away hits the 60 second cooldown.
    await page.getByRole('button', { name: 'Send new codes' }).click();
    await expect(page.getByText('Too many attempts. Please try again later.')).toBeVisible();

    const codes = latestSignup(fake);
    const wrong = codes.emailCode === '000000' ? '111111' : '000000';
    for (let attempt = 1; attempt <= 5; attempt += 1) {
      await retype(page.getByRole('textbox').nth(0), wrong);
      await retype(page.getByRole('textbox').nth(1), wrong);
      await page.getByRole('button', { name: 'Confirm' }).click();
      if (attempt < 5)
        await expect(page.getByText('This code is not correct.').first()).toBeVisible();
    }
    await expect(
      page.getByText('Too many wrong codes. Start again to get new ones.'),
    ).toBeVisible();
    await expect(page.getByRole('button', { name: 'Start again' })).toBeVisible();
    // The 409 of the cooldown is the only network error the browser reports.
    expect(problems.filter((p) => !/409/.test(p))).toEqual([]);
    await context.close();
  });

  test('signup says it is not connected yet when the function is missing', async ({ browser }) => {
    const context = await browser.newContext();
    // The gateway answers 404 for a function that is not deployed (with CORS headers, like Supabase).
    await installFunctionFake(context, 'signup', () => ({
      status: 404,
      body: { message: 'Requested function was not found' },
    }));
    const page = await context.newPage();
    const problems = collectConsoleProblems(page);
    await page.goto('/signup');
    const a = newApplicant('NoFunction');
    await fillDetails(page, a, { invited: false });
    await fillAccount(page, a, { invited: false });
    await acceptConsents(page);
    await expect(
      page.getByText('Signup is not connected yet. Please try again later.'),
    ).toBeVisible();
    expect(problems.filter((p) => !NOT_DEPLOYED.test(p))).toEqual([]);
    await context.close();
  });
});

test.describe('the verification queue', () => {
  test.skip(({ isMobile }) => isMobile, 'desktop');

  test('a chairman and a secretary are refused; a parent with an unknown child cannot be approved, a rejection erases the applicant', async ({
    page,
    browser,
  }) => {
    test.setTimeout(90_000);
    for (const key of ['u-advisor', 'u-officer']) {
      const context = await browser.newContext();
      const refused = await context.newPage();
      await signInAs(refused, key);
      await refused.goto('/verification');
      await expect(
        refused.getByRole('heading', { level: 1, name: FORBIDDEN_HEADING }),
      ).toBeVisible();
      await context.close();
    }

    // A parent whose child DeM ID is nobody's (the function fake does the signup, no browser needed).
    const fake = createSignupFake();
    const a = newApplicant('Parent');
    const start = await fake.handle({
      action: 'start',
      input: {
        memberType: 'parent',
        firstName: a.firstName,
        lastName: a.lastName,
        email: a.email,
        phone: a.phone,
        birthDate: '1980-05-05',
        chapterId: CH1,
        demId: null,
        childDemId: 'DEM-NOBODY-HOLDS-THIS',
        password: PASSWORD,
        consents: { privacy: true, terms: true, photo: false },
        invitationToken: null,
      },
    });
    expect(start.status).toBe(200);
    const { id, emailCode, phoneCode } = latestSignup(fake);
    const verified = await fake.handle({ action: 'verify', signupId: id, emailCode, phoneCode });
    expect(verified.body).toMatchObject({ verified: true, status: 'pending_verification' });

    const problems = collectConsoleProblems(page);
    await signInAs(page, 'u-admin');
    await page.goto('/verification');
    const card = page
      .getByRole('heading', { level: 2, name: fullName(a) })
      .locator('xpath=ancestor::article');
    await expect(card.getByText("No member has this child's DeM ID.")).toBeVisible();
    await page.getByRole('button', { name: `Review ${fullName(a)}` }).click();
    const drawer = page.getByRole('dialog', { name: fullName(a) });
    await expect(drawer.getByRole('button', { name: 'Approve' })).toBeDisabled();

    // Reject with a short reason (refused in the form), then a proper one.
    await drawer.getByRole('button', { name: 'Reject' }).click();
    const confirm = page.getByRole('alertdialog');
    await confirm.getByLabel(/Reason/).fill('no');
    await confirm.getByRole('button', { name: 'Reject' }).click();
    await expect(confirm.getByText('Give a reason of at least 5 characters.')).toBeVisible();
    await confirm.getByLabel(/Reason/).fill('Not on the member list');
    await confirm.getByRole('button', { name: 'Reject' }).click();
    await expect(page.getByText(`${fullName(a)} rejected.`)).toBeVisible();
    await expect(page.getByRole('heading', { level: 2, name: fullName(a) })).toHaveCount(0);

    // The applicant is erased: the e-mail no longer signs in.
    const other = await browser.newContext();
    const stranger = await other.newPage();
    await signInByEmail(stranger, a.email);
    await expect(stranger.getByRole('alert')).toBeVisible();
    await other.close();
    expect(problems).toEqual([]);
  });
});

test.describe('audience insights', () => {
  test.skip(({ isMobile }) => isMobile, 'desktop');

  test('a chairman sees the totals of their chapter, or "too few responses" when the group is small', async ({
    page,
  }) => {
    const problems = collectConsoleProblems(page);
    await signInAs(page, 'u-advisor');
    const insights = (
      await (await apiAs('u-advisor')).rpc('onboarding_insights', { p_chapter_id: CH1 })
    ).data as { suppressed: boolean; respondents: number | null };
    await page.goto('/events');
    const panel = page.locator('details').filter({ hasText: 'Your audience' });
    await expect(panel).toBeVisible();
    await panel.locator('summary').click();
    if (insights.suppressed) {
      await expect(panel.getByRole('status')).toHaveText('Too few responses to show');
    } else {
      await expect(panel.getByRole('heading', { level: 3, name: 'Top interests' })).toBeVisible();
      if (insights.respondents === null) {
        await expect(panel.getByRole('status').first()).toHaveText('Too few responses to show');
      }
    }
    expect(problems).toEqual([]);
  });

  test('a secretary has no event.create and no insights', async ({ page }) => {
    await signInAs(page, 'u-officer');
    await page.goto('/events');
    await expect(page.getByText(/Your audience/)).toHaveCount(0);
  });
});

test.describe('on a phone', () => {
  test('the code entry step reflows at 390 px @mobile', async ({ browser }) => {
    const fake = createSignupFake();
    const context = await applicantContext(browser, fake);
    const page = await context.newPage();
    const problems = collectConsoleProblems(page);
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto('/signup');
    await signUpToCodes(page, newApplicant('Phone'), { invited: false });
    expect(await noHorizontalScroll(page)).toBe(true);
    await page.setViewportSize({ width: 320, height: 800 });
    expect(await noHorizontalScroll(page)).toBe(true);
    const codes = latestSignup(fake);
    await typeCodes(page, codes);
    await page.getByRole('button', { name: 'Confirm' }).click();
    await expect(page.getByText('Your account is waiting for verification')).toBeVisible();
    expect(problems).toEqual([]);
    await context.close();
  });
});
