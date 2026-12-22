import path from 'node:path';

import { expect, test } from '@playwright/test';

import { adminClient } from '../src/test/stack/client';
import { expectReflow, pressOn } from './support/checks';
import { collectConsoleProblems } from './support/console';
import { newActiveMember, signInByEmail } from './support/signupFlow';
import { resetFunctionLimits } from './support/sink';

/** M4b avatar: the upload is replaced by a copy made by `avatar-resize`. */

const AVATAR = path.resolve(import.meta.dirname, 'fixtures/avatar.png');

test('@mobile an uploaded photo is resized, shown and the original removed', async ({ page }) => {
  test.setTimeout(90_000);
  const member = await newActiveMember('M4bAvatar');
  const problems = collectConsoleProblems(page);
  await signInByEmail(page, member.email);
  await expect(
    page.getByRole('heading', { level: 1, name: /^Good (morning|afternoon|evening), / }),
  ).toBeVisible();
  await page.goto('/profile');
  const personal = page.locator('#personal');
  await personal.locator('input[type="file"]').setInputFiles(AVATAR);
  await expect(personal.getByText('New photo selected. Save to keep it.')).toBeVisible();
  resetFunctionLimits();
  await pressOn(personal.getByRole('button', { name: 'Save changes' }));
  await expect(page.getByText('Your profile was saved.')).toBeVisible();

  await page.reload();
  const image = page.locator('#personal img').first();
  await expect(image).toHaveAttribute('src', /\/avatars\/[^?]+\.webp\?/);
  // The app already sends a 256 px square, and the function never makes a picture larger.
  await expect
    .poll(() => image.evaluate((el: HTMLImageElement) => [el.naturalWidth, el.naturalHeight]))
    .toEqual([256, 256]);
  await expectReflow(page);
  const stored = await adminClient().storage.from('avatars').list(`${member.id}/avatar`);
  expect(stored.data?.map((object) => path.extname(object.name))).toEqual(['.webp']);
  expect(problems).toEqual([]);
});
