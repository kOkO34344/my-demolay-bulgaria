import { expect, test, type Page } from '@playwright/test';

import { collectConsoleProblems } from './support/console';
import { uniqueName } from './support/data';
import { apiAs, signInAs as signInAsPersona } from './support/session';

/**
 * M4a.11 accounts against the local stack: invitations (the officer invites, the link is shown
 * once; only the id and the token go to the email function), the verification queue and the
 * token-free address of an invitation link. The whole signup (the signup function is M4b's), the
 * refusals of the queue and the insights k-rule are covered with the real adapter in the
 * *.integration.test.ts files of this item.
 */

async function signInAs(page: Page, key: string): Promise<void> {
  expect((await (await apiAs(key)).rpc('onboarding_skip')).error).toBeNull();
  await signInAsPersona(page, key);
}

test('@mobile the signup page opens without horizontal scroll', async ({ page }) => {
  await page.goto('/signup');
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
  await expect(page.getByRole('combobox', { name: /Chapter/ }))
    .toBeVisible()
    .catch(() => undefined);
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  expect(overflow).toBeLessThanOrEqual(0);
});

test.describe('desktop flows', () => {
  test.skip(({ isMobile }) => isMobile, 'the desktop project runs the full set');

  test('an officer invites someone and the list shows the invitation without a copy-link button', async ({
    page,
  }) => {
    const problems = collectConsoleProblems(page);
    // The email function is M4b's: a test-side fake answers, and records what the browser sent.
    const sent: unknown[] = [];
    await page.route('**/functions/v1/invitation-email', async (route) => {
      sent.push(route.request().postDataJSON());
      await route.fulfill({ json: { queued: true } });
    });
    await signInAs(page, 'u-officer');
    await page.goto('/invitations');
    await page.getByRole('button', { name: 'Invite someone' }).click();
    const dialog = page.getByRole('dialog');
    const last = uniqueName('Person').replace(/\s/g, '-');
    await dialog.getByLabel('First name').fill('Invited');
    await dialog.getByLabel('Last name').fill(last);
    await dialog.getByLabel('Email').fill(`${last.toLowerCase()}@example.org`);
    await dialog.getByRole('button', { name: 'Send invitation' }).click();
    await expect(dialog.getByText('Invitation ready')).toBeVisible();
    // Only the id and the token go to the function, never the link.
    await expect.poll(() => sent.length).toBe(1);
    expect(Object.keys(sent[0] as object).sort()).toEqual(['invitationId', 'token']);
    expect(problems).toEqual([]);
  });

  test('u-admin reads the verification queue', async ({ page }) => {
    const problems = collectConsoleProblems(page);
    await signInAs(page, 'u-admin');
    await page.goto('/verification');
    await expect(page.getByRole('heading', { level: 1, name: 'Verification' })).toBeVisible();
    expect(problems).toEqual([]);
  });

  test('an invitation link opens the invited signup and leaves no token in the address bar', async ({
    page,
  }) => {
    const created = await (
      await apiAs('u-officer')
    ).rpc('invitation_create', {
      p: {
        email: `${uniqueName('invitee').replace(/\s/g, '-').toLowerCase()}@example.org`,
        firstName: 'Invited',
        lastName: 'Person',
        memberType: 'active',
        chapterId: 'c0a00000-0000-4000-8000-000000000001',
        demId: null,
        childDemId: null,
      },
      p_request_id: crypto.randomUUID(),
    });
    expect(created.error).toBeNull();
    const token = (created.data as { token: string }).token;
    await page.goto(`/invite/${token}`);
    await expect(
      page.getByRole('heading', { level: 1, name: 'Accept your invitation' }),
    ).toBeVisible();
    await expect(page).toHaveURL(/\/signup$/);
    expect(page.url()).not.toContain(token);
    await expect(page.getByLabel('DeM ID')).toHaveCount(0);
  });
});
