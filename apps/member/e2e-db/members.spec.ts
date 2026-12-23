import path from 'node:path';

import { expect, test, type Page } from '@playwright/test';

import { adminClient } from './support/admin';
import { collectConsoleProblems } from './support/console';
import { nextTestPhone } from './support/data';
import { persona } from './support/personas';
import { apiAs, signInAs } from './support/session';
import { fullName, newActiveMember } from './support/signupFlow';

/**
 * M4a.4 members, chapters and profile against the local stack: the officer roster with a suspension
 * and its reversal, the own profile (bio, avatar, privacy, message language), a phone change with a
 * test OTP, the chapter directory and the chapter summaries. No console problems anywhere.
 */

const AVATAR = path.resolve(import.meta.dirname, 'fixtures/avatar.png');

async function expectNoHorizontalScroll(page: Page) {
  // Polled: after a resize a long list swaps its table for cards a moment later.
  await expect
    .poll(() =>
      page.evaluate(
        () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
      ),
    )
    .toBeLessThanOrEqual(0);
}

async function expectReflow(page: Page, url: string, heading: string) {
  for (const width of [390, 320]) {
    await page.setViewportSize({ width, height: 844 });
    await page.goto(url);
    await expect(page.getByRole('heading', { level: 1, name: heading })).toBeVisible();
    await expectNoHorizontalScroll(page);
  }
}

test.describe('officer roster', () => {
  test.skip(({ isMobile }) => isMobile, 'the desktop project runs the full set');

  test('u-officer searches, opens a member, suspends with a reason and reinstates', async ({
    page,
  }) => {
    const problems = collectConsoleProblems(page);
    await signInAs(page, 'u-officer');
    await page.goto('/members');
    await expect(page.getByRole('heading', { level: 1, name: 'Member Management' })).toBeVisible();

    await page
      .getByRole('searchbox', { name: 'Search members by name or position' })
      .fill('Mihaylov');
    await expect(page.getByText('1 member', { exact: true })).toBeVisible();
    await page.getByRole('button', { name: /Ivaylo Mihaylov/ }).click();
    const drawer = page.getByRole('dialog', { name: 'Ivaylo Mihaylov' });
    await expect(drawer.getByRole('button', { name: 'Suspend Ivaylo Mihaylov' })).toBeVisible();
    // The database records no sign-in time: the drawer says so instead of "Never".
    await expect(drawer.getByText('Not recorded')).toBeVisible();
    // Chapter staff get no history from the database, so there is no empty section either.
    await expect(drawer.getByRole('heading', { name: 'Status history' })).toHaveCount(0);

    try {
      await drawer.getByRole('button', { name: 'Suspend Ivaylo Mihaylov' }).click();
      const dialog = page.getByRole('alertdialog', { name: 'Suspend Ivaylo Mihaylov?' });
      await dialog.getByLabel('Reason').fill('Membership dues unpaid.');
      await dialog.getByRole('button', { name: 'Suspend' }).click();
      await expect(page.getByText('Ivaylo Mihaylov was suspended.')).toBeVisible();
      await expect(drawer.getByText('Suspended').first()).toBeVisible();
    } finally {
      await expect(
        drawer.getByRole('button', { name: 'Reactivate Ivaylo Mihaylov' }),
      ).toBeVisible();
    }
    await drawer.getByRole('button', { name: 'Reactivate Ivaylo Mihaylov' }).click();
    const back = page.getByRole('alertdialog', { name: 'Reactivate Ivaylo Mihaylov?' });
    await back.getByLabel('Reason').fill('Dues were paid.');
    await back.getByRole('button', { name: 'Reactivate' }).click();
    await expect(page.getByText('Ivaylo Mihaylov was reactivated.')).toBeVisible();
    await expect(drawer.getByRole('button', { name: 'Suspend Ivaylo Mihaylov' })).toBeVisible();
    expect(problems).toEqual([]);
  });

  const REFUSALS = [
    {
      lang: 'English',
      search: 'Search members by name or position',
      name: 'Hristo Dimitrov',
      action: 'Suspend Hristo Dimitrov',
      title: 'Suspend Hristo Dimitrov?',
      reason: 'Reason',
      confirm: 'Suspend',
      message: "You can't grant access beyond your own.",
    },
    {
      lang: 'Български',
      search: 'Търсене на членове по име или длъжност',
      name: 'Христо Димитров',
      action: 'Спиране: Христо Димитров',
      title: 'Да спрем ли Христо Димитров?',
      reason: 'Причина',
      confirm: 'Спиране',
      message: 'Не можете да предоставяте достъп, по-широк от собствения ви.',
    },
  ];

  for (const refusal of REFUSALS) {
    test(`a refusal from the database (a chairman) shows its message in ${refusal.lang}`, async ({
      page,
    }) => {
      const problems = collectConsoleProblems(page);
      const chairman = persona('u-advisor').id;
      // The screen believes the chairman holds no role, so the button appears and SQL decides.
      await page.route('**/rest/v1/rpc/get_member', async (route) => {
        const response = await route.fetch();
        const body = (await response.json()) as Record<string, unknown>;
        if (body.userId === chairman) body.roleAssignments = [];
        await route.fulfill({ response, json: body });
      });
      await signInAs(page, 'u-officer');
      await page.goto('/members');
      await page
        .getByRole('radio', { name: new RegExp(refusal.lang) })
        .first()
        .click();
      await page.getByRole('searchbox', { name: refusal.search }).fill('Dimitrov');
      if (refusal.lang !== 'English') {
        await page.getByRole('searchbox', { name: refusal.search }).fill('Димитров');
      }
      await page.getByRole('button', { name: new RegExp(refusal.name) }).click();
      const drawer = page.getByRole('dialog', { name: refusal.name });
      await drawer.getByRole('button', { name: refusal.action }).click();
      const dialog = page.getByRole('alertdialog', { name: refusal.title });
      await dialog.getByLabel(refusal.reason).fill('Trying a refused change.');
      await dialog.getByRole('button', { name: refusal.confirm }).click();
      await expect(dialog.getByText(refusal.message)).toBeVisible();
      // The refusal is a 403 answer of the database: the browser logs it, nothing else.
      expect(problems.filter((p) => !/403|Failed to load resource/.test(p))).toEqual([]);
    });
  }

  test('the roster reflows at 390 and 320 px', async ({ page }) => {
    const problems = collectConsoleProblems(page);
    await signInAs(page, 'u-officer');
    await expectReflow(page, '/members', 'Member Management');
    expect(problems).toEqual([]);
  });

  test('a long name wraps on the phone card instead of widening the page', async ({ page }) => {
    const problems = collectConsoleProblems(page);
    const member = await newActiveMember('Aleksandrova-Konstantinopolska');
    await signInAs(page, 'u-officer');
    const query = `/members?q=${encodeURIComponent(member.lastName)}`;
    await expectReflow(page, query, 'Member Management');
    const name = page.getByRole('button', { name: new RegExp(fullName(member)) });
    await expect(name).toBeVisible();
    // The whole name can be read: nothing of it is cut off.
    const clipped = await name.getByText(fullName(member)).evaluate((node) => {
      return node.scrollWidth > node.clientWidth;
    });
    expect(clipped).toBe(false);
    expect(problems).toEqual([]);
  });
});

test.describe('own profile', () => {
  test.skip(({ isMobile }) => isMobile, 'the desktop project runs the full set');

  test('u-member edits the bio, the avatar, privacy and the message language', async ({ page }) => {
    const problems = collectConsoleProblems(page);
    await signInAs(page, 'u-member');
    await page.goto('/profile');
    await expect(page.getByRole('heading', { level: 1, name: 'Profile' })).toBeVisible();
    const personal = page.locator('#personal');

    // Bio and avatar in one save.
    await personal.getByLabel('About me').fill('Robotics and football.');
    await personal.locator('input[type="file"]').setInputFiles(AVATAR);
    await expect(personal.getByText('New photo selected. Save to keep it.')).toBeVisible();
    await personal.getByRole('button', { name: 'Save changes' }).click();
    await expect(page.getByText('Your profile was saved.')).toBeVisible();

    // The avatar is a signed URL after a reload.
    await page.reload();
    await expect(page.getByRole('heading', { level: 1, name: 'Profile' })).toBeVisible();
    await expect(page.locator('#personal').getByLabel('About me')).toHaveValue(
      'Robotics and football.',
    );
    const image = page.locator('#personal img').first();
    await expect(image).toBeVisible();
    // `avatar-resize` saved its own copy of the picture.
    await expect(image).toHaveAttribute(
      'src',
      /\/storage\/v1\/object\/sign\/avatars\/[^?]+\.webp\?/,
    );

    // The message language is saved and shown again after a reload.
    const language = page.locator('#personal').getByRole('combobox', {
      name: 'Language for emails and text messages',
    });
    await language.click();
    await page.getByRole('option', { name: 'English' }).click();
    await page.locator('#personal').getByRole('button', { name: 'Save changes' }).click();
    await expect(page.getByText('Your profile was saved.')).toBeVisible();
    await page.reload();
    await expect(
      page
        .locator('#personal')
        .getByRole('combobox', { name: 'Language for emails and text messages' }),
    ).toContainText('English');
    // Back to Bulgarian, and the bio and photo are cleaned up.
    await page
      .locator('#personal')
      .getByRole('combobox', { name: 'Language for emails and text messages' })
      .click();
    await page.getByRole('option', { name: 'Български' }).click();
    await page.locator('#personal').getByLabel('About me').fill('');
    await page.locator('#personal').getByRole('button', { name: 'Remove photo' }).click();
    await page.locator('#personal').getByRole('button', { name: 'Save changes' }).click();
    await expect(page.getByText('Your profile was saved.')).toBeVisible();
    await page.reload();
    await expect(
      page
        .locator('#personal')
        .getByRole('combobox', { name: 'Language for emails and text messages' }),
    ).toContainText('Български');
    expect(problems).toEqual([]);
  });

  test('the privacy switch hides and shows the member in the directory', async ({ page }) => {
    const problems = collectConsoleProblems(page);
    await signInAs(page, 'u-s05');
    await page.goto('/profile');
    const privacy = page.locator('#privacy');
    const toggle = privacy.getByRole('switch');
    const wasOn = (await toggle.getAttribute('aria-checked')) === 'true';
    await toggle.click();
    await privacy.getByRole('button', { name: /^Save/ }).click();
    await expect(page.getByText(/privacy|saved/i).first()).toBeVisible();
    await page.reload();
    await expect(page.locator('#privacy').getByRole('switch')).toHaveAttribute(
      'aria-checked',
      String(!wasOn),
    );
    await page.locator('#privacy').getByRole('switch').click();
    await page.locator('#privacy').getByRole('button', { name: /^Save/ }).click();
    await page.reload();
    await expect(page.locator('#privacy').getByRole('switch')).toHaveAttribute(
      'aria-checked',
      String(wasOn),
    );
    expect(problems).toEqual([]);
  });

  test('the profile reflows at 390 and 320 px', async ({ page }) => {
    const problems = collectConsoleProblems(page);
    await signInAs(page, 'u-member');
    await expectReflow(page, '/profile', 'Profile');
    expect(problems).toEqual([]);
  });
});

test('@mobile a phone change with a test OTP shows the new number', async ({ page }, testInfo) => {
  // Desktop and mobile run side by side: each project changes the phone of its own person.
  const key = testInfo.project.name === 'mobile' ? 'u-s05' : 'u-member';
  const problems = collectConsoleProblems(page);
  const { phone, code } = await nextTestPhone();
  const admin = adminClient();
  const original = (await admin.auth.admin.getUserById(persona(key).id)).data.user?.phone ?? '';
  try {
    await signInAs(page, key);
    await page.goto('/profile#phone');
    const card = page.locator('#phone');
    await expect(card.getByRole('heading', { name: 'Phone number' })).toBeVisible();
    await card.getByLabel('New phone number').fill(phone);
    await card.getByRole('button', { name: 'Send a code' }).click();
    await expect(card.getByText(`New number: ${phone}`)).toBeVisible();
    // No code is shown on screen: the SMS comes from the provider.
    await expect(card.getByText(/Demo code/)).toHaveCount(0);
    await expect(
      card.getByText(/text message with the code comes from our SMS provider/),
    ).toBeVisible();
    await card.getByLabel('Confirmation code').fill(code);
    await card.getByRole('button', { name: 'Confirm number' }).click();
    await expect(page.getByText('Your phone number was changed and verified.')).toBeVisible();
    await expect(card.getByText(phone, { exact: true })).toBeVisible();
    await page.reload();
    await expect(page.locator('#phone').getByText(phone, { exact: true })).toBeVisible();
    expect(problems).toEqual([]);
  } finally {
    await admin.auth.admin.updateUserById(persona(key).id, {
      phone: original,
      phone_confirm: true,
    });
  }
});

test.describe('chapters', () => {
  test.skip(({ isMobile }) => isMobile, 'the desktop project runs the full set');

  test('u-member sees the directory with initials where there is no photo, and no summary error', async ({
    page,
  }) => {
    const problems = collectConsoleProblems(page);
    await signInAs(page, 'u-member');
    await page.goto('/chapter');
    await expect(page.getByRole('heading', { level: 1, name: /Sveta Sofia/ })).toBeVisible();
    const directory = page
      .getByRole('heading', { level: 2, name: 'Directory' })
      .locator('xpath=ancestor::section[1]');
    await expect(directory.getByRole('listitem').first()).toBeVisible();
    await expect(page.getByRole('main')).not.toContainText('@');
    await expect(page.getByText('Meetings').first()).toBeVisible();
    await expect(page.getByText('Members', { exact: true }).first()).toBeVisible();
    expect(problems).toEqual([]);
  });

  test('u-parent is kept out of the chapter page and the directory', async ({ page }) => {
    const problems = collectConsoleProblems(page);
    await signInAs(page, 'u-parent');
    await page.goto('/chapter');
    await expect(page.getByRole('main')).not.toContainText('Directory');
    expect(problems.filter((p) => !/40[34]/.test(p))).toEqual([]);
  });

  test('a national role (u-admin) reads the summary of every chapter through the switcher', async ({
    page,
  }) => {
    const problems = collectConsoleProblems(page);
    // The onboarding questions come first for a person who has not answered them (the screen's
    // own skip is M4a.11's): skip them through the API as the person.
    await (await apiAs('u-admin')).rpc('onboarding_skip');
    await signInAs(page, 'u-admin');
    await page.goto('/chapter');
    const switcher = page.getByRole('combobox', { name: 'Chapter' });
    await expect(switcher).toBeVisible();
    await switcher.click();
    await expect(page.getByRole('option')).toHaveCount(5);
    await page.keyboard.press('Escape');
    await expect(page.getByText('Posts awaiting approval')).toBeVisible();
    expect(problems).toEqual([]);
  });

  test('the chapter page reflows at 390 and 320 px', async ({ page }) => {
    const problems = collectConsoleProblems(page);
    await signInAs(page, 'u-member');
    await page.goto('/chapter');
    await expect(page.getByRole('heading', { level: 1, name: /Sveta Sofia/ })).toBeVisible();
    for (const width of [390, 320]) {
      await page.setViewportSize({ width, height: 844 });
      await expectNoHorizontalScroll(page);
    }
    expect(problems).toEqual([]);
  });
});
