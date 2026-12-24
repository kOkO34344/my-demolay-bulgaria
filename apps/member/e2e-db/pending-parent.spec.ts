import { expect, test } from '@playwright/test';

import { collectConsoleProblems } from './support/console';
import { apiAs } from './support/session';
import {
  SIGNUP_PASSWORD,
  newApplicant,
  signInByEmail,
  signupCall,
  signupCodes,
  type Applicant,
} from './support/signupFlow';

/**
 * M2d.8 against the local stack and the real access-token hook: the parent of a child under 14, whose
 * own account still waits for approval, signs in to a restricted session, sees only the parent screen,
 * gives the consent, and the administrator then approves both accounts. The parent is trusted only once an
 * administrator links them: a DeM ID typed at signup alone gives no session. A pending parent whose child is
 * 14 or older is still refused at sign-in. Ids are UUIDs; names, emails, DeM IDs and phones are unique per run.
 */

const CH1 = 'c0a00000-0000-4000-8000-000000000001';

type Kind = 'active' | 'parent';

async function signUp(a: Applicant, kind: Kind, over: Record<string, unknown>): Promise<string> {
  const options = (await (await apiAs('u-admin')).rpc('signup_options')).data as {
    consentVersions: unknown;
  };
  const start = await signupCall({
    action: 'start',
    input: {
      memberType: kind,
      firstName: a.firstName,
      lastName: a.lastName,
      email: a.email,
      phone: a.phone,
      birthDate: a.birthDate,
      chapterId: CH1,
      demId: kind === 'parent' ? null : a.demId,
      childDemId: null,
      password: SIGNUP_PASSWORD,
      consents: { privacy: true, terms: true, photo: true },
      consentVersions: options.consentVersions,
      invitationToken: null,
      ...over,
    },
  });
  expect(start.status).toBe(200);
  const id = (start.body as { signupId: string }).signupId;
  const verified = await signupCall({ action: 'verify', signupId: id, ...(await signupCodes(a)) });
  expect(verified.body).toMatchObject({ verified: true });
  return id;
}

const yearsAgo = (years: number) => `${new Date().getUTCFullYear() - years}-01-02`;

test.describe('a pending parent of a child waiting for consent', () => {
  test.skip(({ isMobile }) => isMobile, 'desktop');

  test('signs in to the parent screen only, gives the consent, and both accounts open on approval', async ({
    page,
  }) => {
    test.setTimeout(120_000);
    const problems = collectConsoleProblems(page);
    const child = { ...newApplicant('Child'), birthDate: yearsAgo(13) };
    const parent = { ...newApplicant('Guardian'), birthDate: '1980-05-05' };
    // The signup id is the account's user id.
    const childId = await signUp(child, 'active', {});
    const parentId = await signUp(parent, 'parent', { childDemId: child.demId });

    // A DeM ID typed by the parent alone is not trusted: no session until an administrator links them.
    await signInByEmail(page, parent.email, SIGNUP_PASSWORD);
    await expect(page.getByRole('alert').filter({ hasText: "Couldn't sign in" })).toContainText(
      /waiting for verification/,
    );
    const linked = await (
      await apiAs('u-admin')
    ).rpc('parent_link_add', {
      p_parent_id: parentId,
      p_child_id: childId,
      p_request_id: crypto.randomUUID(),
    });
    expect(linked.error).toBeNull();

    // The restricted session: the parent screen, nothing else.
    await signInByEmail(page, parent.email, SIGNUP_PASSWORD);
    await expect(page).toHaveURL(/\/welcome\?step=parent-consent$/);
    await expect(
      page.getByRole('heading', { level: 1, name: "Your child's consent" }),
    ).toBeVisible();
    await expect(page.getByRole('navigation')).toHaveCount(0);
    for (const path of ['/', '/events', '/news', '/admin', '/verification']) {
      await page.goto(path);
      await expect(page).toHaveURL(/\/welcome\?step=parent-consent$/);
    }
    await page.getByRole('checkbox', { name: /terms of use/ }).check();
    await page.getByRole('checkbox', { name: /privacy notice/ }).check();
    await page.getByRole('button', { name: 'Give consent' }).click();
    await expect(
      page.getByRole('status').filter({ hasText: 'The consent is recorded.' }),
    ).toBeVisible();

    // The administrator approves both; the parent then has the whole app.
    const admin = await apiAs('u-admin');
    const decided = await admin.rpc('minor_review_decide', {
      p_child_id: childId,
      p_decision: 'approve',
      p_reason: null,
      p_request_id: crypto.randomUUID(),
    });
    expect(decided.error).toBeNull();
    await page.getByRole('button', { name: 'Sign out' }).click();
    await signInByEmail(page, parent.email, SIGNUP_PASSWORD);
    await expect(page).not.toHaveURL(/step=parent-consent/);
    await expect(page.getByRole('navigation').first()).toBeVisible();
    expect(problems.filter((p) => !/40\d|Failed to load resource/.test(p))).toEqual([]);
  });

  test('is refused at sign-in when the child is 14 or older', async ({ page }) => {
    test.setTimeout(90_000);
    const child = { ...newApplicant('Teen'), birthDate: yearsAgo(16) };
    const parent = { ...newApplicant('Guardian'), birthDate: '1980-05-05' };
    await signUp(child, 'active', {});
    await signUp(parent, 'parent', { childDemId: child.demId });
    await signInByEmail(page, parent.email, SIGNUP_PASSWORD);
    await expect(page.getByRole('alert').filter({ hasText: "Couldn't sign in" })).toContainText(
      /waiting for verification/,
    );
    await expect(page).toHaveURL(/\/login/);
  });
});
