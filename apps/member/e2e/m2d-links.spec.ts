import { expect, test, type Locator, type Page } from '@playwright/test';

/**
 * M2d cross-screen links (written with M2d.10 because it sees every screen of the launch flow), on
 * the mock backend: the administrator opens wave 1, an advisor claims the simulated link and goes
 * through the wizard, the administrator sees the person as signed up and reads the restricted block
 * (one audit entry), a minor of 15 and a parent sign up and are approved together, the seeded
 * under-14 waits for the parent's consent, and the senior job moves a person with the clock past a
 * birthday while a Master Councillor keeps the role. Then every new route, reflow at 390 and 320 px,
 * and the denials. Every name, address and link is fictional (the seeded demo registry).
 */

const ADMIN = ['admin.demo', 'Demo!Admin2026'] as const;
const PASSWORD = 'Test!Claim2026';
const MINOR15 = 'c1a10000000000000000000000000003';
const MINOR13 = 'c1a10000000000000000000000000004';
const TOKENS = {
  adult: 'c1a10000000000000000000000000001',
  noBirthDate: 'c1a10000000000000000000000000002',
} as const;
const ANSWER = 'I enjoy hiking, reading about history and helping to organise chapter events.';
const DENIED = "You don't have access to this page";

function collectConsoleProblems(page: Page): string[] {
  const problems: string[] = [];
  page.on('console', (message) => {
    if (message.type() === 'error' || message.type() === 'warning')
      problems.push(`${message.type()}: ${message.text()}`);
  });
  page.on('pageerror', (error) => problems.push(`pageerror: ${error.message}`));
  return problems;
}

async function signIn(page: Page, username: string, password: string) {
  await page.goto('/login');
  await page.getByLabel('Username').fill(username);
  await page.getByRole('textbox', { name: 'Password' }).fill(password);
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page).toHaveURL(/\/$/);
}

async function signOut(page: Page) {
  await page.goto('/more');
  await page.getByRole('main').getByRole('button', { name: 'Sign out' }).click();
  await expect(page).toHaveURL(/\/login$/);
}

async function noHorizontalScroll(page: Page, widths: readonly number[] = [390, 320]) {
  const fits = () =>
    page.evaluate(
      () => document.documentElement.scrollWidth <= document.documentElement.clientWidth,
    );
  const size = page.viewportSize();
  for (const width of widths) {
    await page.setViewportSize({ width, height: size?.height ?? 844 });
    expect(await fits(), `${page.url()}: no horizontal scroll at ${width}px`).toBe(true);
  }
  await page.setViewportSize(size ?? { width: 390, height: 844 });
}

/** Phone (when asked), password, the terms, and the two simulated codes. */
async function createAccount(page: Page, phone?: string) {
  if (phone) await page.getByLabel('Phone').fill(phone);
  await page.getByRole('textbox', { name: 'Password', exact: true }).fill(PASSWORD);
  await page.getByRole('textbox', { name: 'Confirm password' }).fill(PASSWORD);
  await page.getByRole('button', { name: 'Continue' }).click();
  await page.getByRole('checkbox', { name: /terms of use/ }).check();
  await page.getByRole('checkbox', { name: /privacy notice/ }).check();
  await page.getByRole('button', { name: 'Create account' }).click();
  const notice = page.getByText('Simulated codes').locator('..').locator('..');
  const codes = await notice.getByText(/^\d{6}$/).allTextContents();
  // Email code only by default; the SMS step is walked when the build has it on.
  expect(codes).toHaveLength(process.env.E2E_PHONE_VERIFICATION === 'true' ? 2 : 1);
  await page.getByLabel(/^Code sent to [a-z]/).fill(codes[0] ?? '');
  if (codes[1]) await page.getByLabel(/^Code sent to \+359/).fill(codes[1]);
  await page.getByRole('button', { name: 'Confirm' }).click();
}

/**
 * The open parent link and the DeM ID of its child, read from the tab's mock database (fictional
 * data): the one `minor_claim` invitation that no parent has accepted yet.
 */
async function parentLinkAndChildDemId(page: Page) {
  return page.evaluate(() => {
    const raw = JSON.parse(sessionStorage.getItem('mdb.db') ?? '{}') as {
      state?: { collections?: Record<string, Record<string, Record<string, unknown>>> };
    };
    const collections = raw.state?.collections ?? {};
    const open = Object.values(collections.invitations ?? {}).find(
      (invitation) => invitation.kind === 'minor_claim' && invitation.status !== 'accepted',
    );
    const person = Object.values(collections.personRecords ?? {}).find(
      (record) => record.claimedUserId === open?.childUserId,
    );
    const text = (value: unknown) => (typeof value === 'string' ? value : '');
    return { token: text(open?.token), demId: text(person?.demId) };
  });
}

/** A child claims a seeded link with a parent email; the parent follows the emailed link. */
async function childAndParentSignUp(
  page: Page,
  link: string,
  parent: { email: string; first: string; last: string },
) {
  await page.goto(`/invite/${link}`);
  await page.getByRole('button', { name: 'Continue' }).click();
  await page.getByLabel(/Parent's email/).fill(parent.email);
  await page.getByRole('button', { name: 'Continue' }).click();
  await createAccount(page, '+359 888 000 333');
  await expect(page.getByText('Waiting for your parent')).toBeVisible();

  const { token, demId } = await parentLinkAndChildDemId(page);
  expect(token).not.toBe('');
  expect(demId).not.toBe('');
  await page.goto(`/invite/${token}`);
  await page.getByLabel('First name').fill(parent.first);
  await page.getByLabel('Last name').fill(parent.last);
  await page.getByLabel('Date of birth').fill('1980-01-01');
  await page.getByLabel("Your child's DeM ID").fill(demId);
  await page.getByRole('button', { name: 'Continue' }).click();
  await createAccount(page, '+359 888 000 444');
  await expect(page.getByText('Your account is waiting for verification')).toBeVisible();
}

const stepHeading = (page: Page, name: string) =>
  page.getByRole('heading', { level: 2, name, exact: true });

/** Tab from where focus is until the control has it (at most 12 presses), then press Enter. */
async function activateByKeyboard(page: Page, control: Locator) {
  for (let presses = 0; presses < 12; presses += 1) {
    if (await control.evaluate((node) => node === document.activeElement)) break;
    await page.keyboard.press('Tab');
  }
  await expect(control).toBeFocused();
  await page.keyboard.press('Enter');
}

test('the launch flow: wave, claim, wizard, registry, minors, parent consent and the senior job', async ({
  page,
}) => {
  test.setTimeout(180_000);
  const problems = collectConsoleProblems(page);

  // 1. The system administrator previews wave 1 and opens it; the demo links appear once.
  await signIn(page, ...ADMIN);
  await page.goto('/admin/waves');
  await expect(page.getByRole('heading', { level: 2, name: 'Waves' })).toBeVisible();
  await page.getByRole('button', { name: 'Preview wave 1' }).click();
  await expect(page.getByRole('heading', { name: 'Preview of wave 1' })).toBeVisible();
  await page.getByRole('button', { name: 'Open wave 1' }).click();
  const confirmOpen = page.getByRole('alertdialog');
  await expect(confirmOpen).toContainText('sign-up links will be sent');
  await page.keyboard.type('1');
  await confirmOpen.getByRole('button', { name: /^Send \d+ links?$/ }).click();
  const result = page.getByRole('region', { name: 'Result for wave 1' });
  await expect(result).toContainText(/\d+ links? sent\./);
  const links = await result
    .getByRole('link', { name: /^Demo link/ })
    .evaluateAll((anchors) => anchors.map((a) => a.getAttribute('href') ?? ''));
  expect(links.length).toBeGreaterThan(0);
  expect(links[0]).toMatch(/^\/invite\/[0-9a-f]{32}$/);

  // 2. An advisor follows the first simulated link, claims, confirms, adds the missing phone.
  await signOut(page);
  await page.goto(links[0]!);
  await expect(
    page.getByRole('heading', { level: 1, name: 'Open your DeMolay account' }),
  ).toBeVisible();
  await expect(page.getByText('Advisor', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Continue' }).click();
  await expect(page.getByLabel('Phone')).toHaveValue('');
  await createAccount(page, '+359 888 000 555');
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible();

  // 3. The wizard: confirm, skip the photo, the enrichment answers, the questionnaire, home.
  await page.goto('/');
  await expect(page).toHaveURL(/\/welcome/);
  await page.getByRole('button', { name: 'Yes, this is correct' }).click();
  await expect(stepHeading(page, 'Add a profile photo')).toBeVisible();
  await page.getByRole('button', { name: 'Skip for now' }).click();
  await expect(stepHeading(page, 'Tell us about yourself')).toBeVisible();
  for (const box of await page.getByRole('textbox').all()) await box.fill(ANSWER);
  await page.getByRole('button', { name: 'Save and continue' }).click();
  await expect(page).toHaveURL(/\/onboarding/);
  await page.getByRole('checkbox', { name: 'Sports' }).check();
  await page.getByRole('checkbox', { name: 'Saturdays' }).check();
  await page.getByRole('button', { name: 'Save answers' }).click();
  await expect(page).not.toHaveURL(/\/(welcome|onboarding)/);
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible();

  // 4. The administrator sees the person as signed up and reads the restricted block once.
  await signOut(page);
  await signIn(page, ...ADMIN);
  await page.goto('/admin/people?q=Asen');
  await signOut(page);
  await signIn(page, ...ADMIN);
  await page.goto('/admin/people?q=Asen');
  await page
    .getByRole('button', { name: /Asen Popov/ })
    .first()
    .click();
  const drawer = page.getByRole('dialog');
  await expect(drawer.getByText('Signed up', { exact: true }).first()).toBeVisible();
  await expect(drawer.getByText('+359 888 000 555')).toBeVisible();
  await drawer.getByRole('button', { name: 'Show restricted data' }).click();
  await expect(drawer.getByText('Example Works Ltd.')).toBeVisible();
  await page.goto('/admin/audit');
  const auditTable = page.getByRole('table').first();
  await expect(auditTable).toContainText('Opened a rollout wave');
  await expect(auditTable).toContainText('Claimed a person record');
  await expect(
    auditTable.getByRole('row').filter({ hasText: 'Viewed restricted person data' }),
  ).toHaveCount(1);

  // 5. A minor of 15 claims with a parent email; the parent makes an account from the link; the
  //    administrator reviews both and approves. The seeded person of 13 claims and waits.
  await signOut(page);
  await childAndParentSignUp(page, MINOR15, {
    email: 'parent.person@example.org',
    first: 'Pavel',
    last: 'Exampleov',
  });
  await childAndParentSignUp(page, MINOR13, {
    email: 'parent.thirteen@example.org',
    first: 'Petar',
    last: 'Exampleov',
  });
  await signIn(page, ...ADMIN);
  await page.goto('/verification?view=minors');
  await expect(page.getByRole('heading', { level: 2, name: 'Minors and parents' })).toBeVisible();
  // Two claims and the demo seed's self-signup 14-year-old, who waits for a parent.
  await expect(page.getByTestId('minor-card')).toHaveCount(3);

  const card15 = page.getByTestId('minor-card').filter({ hasText: '15 years old' });
  await expect(card15).toContainText('example.org');
  await expect(card15).not.toContainText('parent.person');
  await card15.getByRole('button', { name: /^Review both: / }).click();
  const review15 = page.getByRole('dialog', { name: 'Review both accounts' });
  await activateByKeyboard(page, review15.getByRole('button', { name: 'Approve both' }));
  const approve = page.getByRole('alertdialog', { name: 'Approve both accounts?' });
  await activateByKeyboard(page, approve.getByRole('button', { name: 'Approve both' }));
  await expect(page.getByTestId('minor-card')).toHaveCount(2);

  // 6. The person of 13 stays waiting for the parent's consent; Approve is off.
  const card13 = page.getByTestId('minor-card').filter({ hasText: '13 years old' });
  await expect(card13).toContainText("Waiting for the parent's consent");
  await card13.getByRole('button', { name: /^Review both: / }).click();
  const review13 = page.getByRole('dialog', { name: 'Review both accounts' });
  await expect(review13.getByText('Not given yet')).toBeVisible();
  await expect(review13.getByRole('button', { name: 'Approve both' })).toBeDisabled();
  await page.keyboard.press('Escape');
  await expect(review13).toBeHidden();

  // 7. The clock moves past birthdays; the senior job runs when the app loads. A person record and
  //    a member become seniors; the Master Councillor keeps the open role.
  await page.goto('/admin/people?q=Ustin');
  await page
    .getByRole('button', { name: /Ustin Vasilev/ })
    .first()
    .click();
  await expect(page.getByRole('dialog').getByText('Active member', { exact: true })).toBeVisible();
  await page.goto('/admin/members?q=Daniel');
  const daniel = page.getByRole('row').filter({ hasText: 'Daniel Iliev' });
  await expect(daniel).toContainText('Active member');
  await signOut(page);
  await page.clock.setFixedTime(new Date('2030-12-24T10:00:00+02:00'));
  await page.reload();
  await signIn(page, ...ADMIN);
  await page.goto('/admin/people?q=Ustin');
  await page
    .getByRole('button', { name: /Ustin Vasilev/ })
    .first()
    .click();
  await expect(page.getByRole('dialog').getByText('Senior', { exact: true })).toBeVisible();
  await page.goto('/admin/members?q=Daniel');
  await expect(page.getByRole('row').filter({ hasText: 'Daniel Iliev' })).toContainText('Senior');
  await page.goto('/admin/roles');
  const role = page.getByRole('row').filter({ hasText: 'Daniel Iliev' });
  await expect(role).toContainText('Master Councillor');
  await expect(role).toContainText('From position mapping');
  await page.goto('/admin/audit');
  await expect(page.getByRole('table').first()).toContainText('Moved to senior at 21');
  expect(problems).toEqual([]);
});

test('the new parent of a person under 14 signs in to a restricted screen, gives the consent and both accounts open', async ({
  page,
}) => {
  test.setTimeout(120_000);
  const problems = collectConsoleProblems(page);
  const parent = { email: 'parent.thirteen@example.org', first: 'Petar', last: 'Exampleov' };
  await childAndParentSignUp(page, MINOR13, parent);
  await expect(page.getByText(/give the consent that your child's account needs/)).toBeVisible();

  // The parent's account is still pending, and the only screen it opens is the parent's.
  await page.goto('/login');
  await page.getByLabel('Username').fill(parent.email);
  await page.getByRole('textbox', { name: 'Password' }).fill(PASSWORD);
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page).toHaveURL(/\/welcome\?step=parent-consent$/);
  await expect(page.getByRole('heading', { level: 1, name: "Your child's consent" })).toBeVisible();
  await expect(page.getByRole('navigation')).toHaveCount(0);
  for (const path of ['/', '/events', '/news', '/profile', '/admin', '/verification']) {
    await page.goto(path);
    await expect(page).toHaveURL(/\/welcome\?step=parent-consent$/);
    await expect(page.getByRole('heading', { level: 1 })).toHaveText("Your child's consent");
  }
  await noHorizontalScroll(page);

  // The consent: a box on behalf of the child, then the status turns to given.
  await expect(page.getByRole('button', { name: 'Give consent' })).toBeVisible();
  await page.getByRole('checkbox', { name: /terms of use/ }).check();
  await page.getByRole('checkbox', { name: /privacy notice/ }).check();
  await page.getByRole('button', { name: 'Give consent' }).click();
  await expect(
    page.getByRole('status').filter({ hasText: 'The consent is recorded.' }),
  ).toBeVisible();
  await page.getByRole('button', { name: 'Sign out' }).click();
  await expect(page).toHaveURL(/\/login$/);

  // The administrator sees the item ready and approves both accounts.
  await signIn(page, ...ADMIN);
  await page.goto('/verification?view=minors');
  const card = page.getByTestId('minor-card').filter({ hasText: '13 years old' });
  await expect(card).not.toContainText("Waiting for the parent's consent");
  await card.getByRole('button', { name: /^Review both: / }).click();
  const review = page.getByRole('dialog', { name: 'Review both accounts' });
  await expect(review.getByRole('button', { name: 'Approve both' })).toBeEnabled();
  await activateByKeyboard(page, review.getByRole('button', { name: 'Approve both' }));
  const approve = page.getByRole('alertdialog', { name: 'Approve both accounts?' });
  await activateByKeyboard(page, approve.getByRole('button', { name: 'Approve both' }));
  await expect(page.getByTestId('minor-card').filter({ hasText: '13 years old' })).toHaveCount(0);
  await page.goto('/admin/members?q=Exampleov');
  await expect(page.getByRole('row').filter({ hasText: 'Petar Exampleov' })).toContainText(
    'Active',
  );
  await signOut(page);

  // The parent now signs in to the whole app: an active account's first sign-in opens the onboarding questions.
  await page.goto('/login');
  await page.getByLabel('Username').fill(parent.email);
  await page.getByRole('textbox', { name: 'Password' }).fill(PASSWORD);
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page).not.toHaveURL(/step=parent-consent/);
  await expect(page).toHaveURL(/\/(onboarding)?$/);
  expect(problems).toEqual([]);
});

test('every new route and tab opens for the administrator and reflows at 390 and 320 px', async ({
  page,
}) => {
  test.setTimeout(120_000);
  const problems = collectConsoleProblems(page);
  await signIn(page, ...ADMIN);

  // The mock database is at least two schema versions above the M2c baseline (9), as
  // `src/data/store/schemaVersion.test.ts` pins.
  const version = await page.evaluate(
    () => (JSON.parse(sessionStorage.getItem('mdb.db') ?? '{}') as { version?: number }).version,
  );
  expect(version).toBeGreaterThanOrEqual(11);

  // The tabs and the navigation item lead to the new screens.
  await page.goto('/admin');
  await expect(page).toHaveURL(/\/admin\/members$/);
  const tabs = page.getByRole('navigation', { name: /sections/i });
  await tabs.getByRole('link', { name: 'People', exact: true }).click();
  await expect(page).toHaveURL(/\/admin\/people$/);
  await expect(page.getByRole('heading', { level: 2, name: 'People' })).toBeVisible();
  await tabs.getByRole('link', { name: 'Waves', exact: true }).click();
  await expect(page).toHaveURL(/\/admin\/waves$/);
  await expect(page.getByRole('heading', { level: 2, name: 'Waves' })).toBeVisible();
  await page.goto('/more');
  await page
    .getByRole('main')
    .getByRole('link', { name: /^Account verification/ })
    .click();
  await expect(page).toHaveURL(/\/verification$/);
  await expect(page.getByRole('heading', { level: 1, name: 'Account verification' })).toBeVisible();

  // Every new page, as the administrator.
  const pages = [
    { path: '/admin/people', heading: 'People' },
    { path: '/admin/people?view=noEmail', heading: 'People' },
    { path: '/admin/people?claim=claimed&page=1', heading: 'People' },
    { path: '/admin/waves', heading: 'Waves' },
    { path: '/admin/waves?wave=2', heading: 'Waves' },
    { path: '/verification?view=minors', heading: 'Minors and parents' },
  ];
  for (const { path, heading } of pages) {
    await page.goto(path);
    await expect(page.getByRole('heading', { level: 2, name: heading })).toBeVisible();
    await expect(page.getByText(DENIED)).toHaveCount(0);
    await expect(page.getByRole('heading', { name: 'Page not found' })).toHaveCount(0);
    await noHorizontalScroll(page);
  }
  // The person drawer is a page state of its own.
  await page.goto('/admin/people?q=Asen');
  await page
    .getByRole('button', { name: /Asen Popov/ })
    .first()
    .click();
  await expect(
    page.getByRole('dialog').getByRole('heading', { level: 3, name: 'Contacts' }),
  ).toBeVisible();
  await noHorizontalScroll(page);

  // The wizard and the parent's step (the seeded parent), and the public claim page.
  await signOut(page);
  await signIn(page, 'parent.demo', 'Demo!Parent2026');
  await page.goto('/welcome?step=parent-consent');
  await expect(page.getByRole('heading', { name: "Parent's confirmation" })).toBeVisible();
  await noHorizontalScroll(page);
  await signOut(page);
  await page.goto(`/invite/${TOKENS.adult}`);
  await expect(
    page.getByRole('heading', { level: 1, name: 'Open your DeMolay account' }),
  ).toBeVisible();
  await noHorizontalScroll(page);
  await page.goto(`/invite/${TOKENS.noBirthDate}`);
  await expect(page.getByLabel(/Date of birth/)).toBeVisible();
  await noHorizontalScroll(page);

  await page.goto(`/invite/${TOKENS.adult}`);
  await page.getByRole('button', { name: 'Continue' }).click();
  await createAccount(page, '+359 888 000 666');
  await page.goto('/welcome');
  await expect(stepHeading(page, 'Is your data correct?')).toBeVisible();
  await noHorizontalScroll(page);
  await page.getByRole('button', { name: 'Yes, this is correct' }).click();
  await expect(stepHeading(page, 'Add a profile photo')).toBeVisible();
  await noHorizontalScroll(page);
  await page.getByRole('button', { name: 'Skip for now' }).click();
  await expect(stepHeading(page, 'Tell us about yourself')).toBeVisible();
  await noHorizontalScroll(page);
  expect(problems).toEqual([]);
});

test('the National Secretary sees People without restricted data and is denied Waves', async ({
  page,
}) => {
  const problems = collectConsoleProblems(page);
  // No seeded account holds the National Secretary role alone, so the role of the demo National
  // Coordinator is swapped in the tab's mock database (fictional data) before the page reloads.
  await signIn(page, 'national.officer.demo', 'Demo!National2026');
  await page.evaluate(() => {
    const raw = JSON.parse(sessionStorage.getItem('mdb.db') ?? '{}') as {
      state: { collections: { roleAssignments: Record<string, { role: string }> } };
    };
    const assignment = raw.state.collections.roleAssignments['ra-u-national-officer-pos'];
    if (assignment) assignment.role = 'nat_sec';
    sessionStorage.setItem('mdb.db', JSON.stringify(raw));
  });
  await page.reload();

  await page.goto('/admin');
  const tabs = page.getByRole('navigation', { name: /sections/i });
  await expect(tabs.getByRole('link', { name: 'People', exact: true })).toBeVisible();
  await expect(tabs.getByRole('link', { name: 'Waves', exact: true })).toHaveCount(0);

  await page.goto('/admin/people?q=Asen');
  await page
    .getByRole('button', { name: /Asen Popov/ })
    .first()
    .click();
  const drawer = page.getByRole('dialog');
  await expect(drawer.getByRole('heading', { level: 3, name: 'Contacts' })).toBeVisible();
  await expect(drawer.getByRole('button', { name: 'Show restricted data' })).toHaveCount(0);
  await expect(drawer.getByRole('heading', { name: 'Restricted data' })).toHaveCount(0);
  await page.keyboard.press('Escape');

  await page.goto('/admin/waves');
  await expect(page.getByText(DENIED)).toBeVisible();
  await expect(page.getByRole('article')).toHaveCount(0);
  expect(problems).toEqual([]);
});

test('a chapter secretary is denied every new route', async ({ page }) => {
  const problems = collectConsoleProblems(page);
  await signIn(page, 'officer.demo', 'Demo!Officer2026');
  for (const path of [
    '/admin/people',
    '/admin/waves',
    '/verification',
    '/verification?view=minors',
  ]) {
    await page.goto(path);
    await expect(page.getByText(DENIED)).toBeVisible();
  }
  await expect(page.getByRole('table')).toHaveCount(0);
  expect(problems).toEqual([]);
});
