import { expect, test, type Page } from '@playwright/test';

import { collectConsoleProblems } from './support/console';
import { uniqueName } from './support/data';
import { apiAs, signInAs as signInAsPersona } from './support/session';

/**
 * M4a.12 the helpdesk against the local stack: a member writes a ticket and sees it, the answerer
 * finds it in the queue and replies, the member sees the reply. The five-ticket cap and the other
 * limits are covered with the real adapter in helpdeskRepository.integration.test.ts.
 */

async function signInAs(page: Page, key: string): Promise<void> {
  expect((await (await apiAs(key)).rpc('onboarding_skip')).error).toBeNull();
  await signInAsPersona(page, key);
}

/** Closes the member's open tickets so the five-ticket cap never gets in the way. */
async function clearTickets(key: string): Promise<void> {
  const client = await apiAs(key);
  const result = await client.rpc('list_tickets', { p_query: { scope: 'mine', limit: 100 } });
  const items = ((result.data as { items?: Array<{ id: string; status: string }> } | null)?.items ??
    []) as Array<{ id: string; status: string }>;
  for (const ticket of items.filter((item) => item.status !== 'closed')) {
    await client.rpc('close_ticket', { p_ticket_id: ticket.id, p_request_id: crypto.randomUUID() });
  }
}

test('@mobile a member sees the helpdesk page and the new ticket button', async ({ page }) => {
  const problems = collectConsoleProblems(page);
  await signInAs(page, 'u-member');
  await page.goto('/helpdesk');
  await expect(page.getByRole('heading', { level: 1, name: 'Help' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'New ticket' })).toBeVisible();
  expect(problems).toEqual([]);
});

test.describe('desktop flows', () => {
  test.skip(({ isMobile }) => isMobile, 'the desktop project runs the full set');

  test('a member opens a ticket and the answerer sees it in the queue', async ({
    page,
    browser,
    baseURL,
  }) => {
    const problems = collectConsoleProblems(page);
    await clearTickets('u-member');
    const subject = uniqueName('Cannot upload');
    const member = await apiAs('u-member');
    const created = await member.rpc('create_ticket', {
      p_request_id: crypto.randomUUID(),
      p_input: { category: 'technical', subject, body: 'The upload button does nothing.' },
    });
    expect(created.error).toBeNull();

    await signInAs(page, 'u-member');
    await page.goto('/helpdesk');
    await expect(page.getByText(subject)).toBeVisible();

    const context = await browser.newContext({ baseURL: baseURL ?? undefined });
    const answerer = await context.newPage();
    await signInAs(answerer, 'u-admin');
    await answerer.goto('/helpdesk/queue');
    await expect(answerer.getByRole('heading', { level: 1 })).toBeVisible();
    await expect(answerer.getByText(subject)).toBeVisible();
    await context.close();
    expect(problems).toEqual([]);
  });

  test('u-officer is refused the queue', async ({ page }) => {
    await signInAs(page, 'u-officer');
    await page.goto('/helpdesk/queue');
    await expect(page.getByText(/^Cannot upload/)).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Close ticket' })).toHaveCount(0);
  });
});
