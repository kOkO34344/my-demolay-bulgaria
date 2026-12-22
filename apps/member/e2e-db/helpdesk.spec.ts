import { expect, test, type Page } from '@playwright/test';

import { collectConsoleProblems } from './support/console';
import { uniqueName } from './support/data';
import { apiAs, signInAs as signInAsPersona } from './support/session';

/**
 * M4a.12 helpdesk against the local stack: a member raises a ticket and follows it, an answerer
 * works the queue (counts, reply), the member replies and closes and reopens. Ticket ids are UUIDs;
 * nothing here types a mock id.
 */

/** Signs in; the onboarding questions would otherwise come first. */
async function signInAs(page: Page, key: string): Promise<void> {
  expect((await (await apiAs(key)).rpc('onboarding_skip')).error).toBeNull();
  await signInAsPersona(page, key);
}

async function expectNoHorizontalScroll(page: Page): Promise<void> {
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  expect(overflow).toBeLessThanOrEqual(0);
}

async function raiseTicket(key: string, subject: string): Promise<string> {
  const client = await apiAs(key);
  const result = await client.rpc('create_ticket', {
    p_input: { category: 'technical', subject, body: 'Something is broken for me.' },
    p_request_id: crypto.randomUUID(),
  });
  if (result.error) throw new Error(`create_ticket as ${key}: ${result.error.message}`);
  return (result.data as { id: string }).id;
}

async function closeTicket(key: string, id: string): Promise<void> {
  const client = await apiAs(key);
  await client.rpc('close_ticket', { p_ticket_id: id, p_request_id: crypto.randomUUID() });
}

test('@mobile a member raises a ticket and sees it in the list', async ({ page }) => {
  const problems = collectConsoleProblems(page);
  const subject = uniqueName('Cannot sign in');
  await signInAs(page, 'u-member');
  await page.goto('/helpdesk');
  await expect(page.getByRole('heading', { level: 1, name: 'Help' })).toBeVisible();
  await page.getByRole('button', { name: 'New ticket' }).first().click();
  const dialog = page.getByRole('dialog', { name: 'New ticket' });
  await dialog.getByRole('combobox', { name: 'What is it about?' }).click();
  await page.getByRole('option', { name: 'Something is broken' }).click();
  await dialog.getByRole('textbox', { name: 'Subject' }).fill(subject);
  await dialog.getByRole('textbox', { name: 'Message' }).fill('The page stays white.');
  await dialog.getByRole('button', { name: 'Send ticket' }).click();
  await expect(page.getByText('Your ticket was sent.')).toBeVisible();
  await expect(page.getByRole('dialog', { name: subject })).toContainText('The page stays white.');
  await expectNoHorizontalScroll(page);
  expect(problems).toEqual([]);

  const mine = await (
    await apiAs('u-member')
  ).rpc('list_tickets', {
    p_query: { scope: 'mine', search: subject },
  });
  const [ticket] = (mine.data as { items: Array<{ id: string }> }).items;
  if (ticket) await closeTicket('u-member', ticket.id);
});

test.describe('desktop flows', () => {
  test.skip(({ isMobile }) => isMobile, 'the desktop project runs the full set');

  test('an answerer replies from the queue, the member replies, closes and reopens', async ({
    browser,
  }) => {
    const subject = uniqueName('Queue ticket');
    const ticketId = await raiseTicket('u-member', subject);

    const answererPage = await (await browser.newContext()).newPage();
    const answererProblems = collectConsoleProblems(answererPage);
    await signInAs(answererPage, 'u-admin');
    await answererPage.goto(`/helpdesk/queue?ticket=${ticketId}`);
    await expect(answererPage.getByText(/\d+ open, \d+ answered/)).toBeVisible();
    const drawer = answererPage.getByRole('dialog', { name: subject });
    await expect(drawer).toContainText('Something is broken for me.');
    await drawer.getByRole('textbox', { name: 'Reply as the helpdesk' }).fill('We are on it.');
    await drawer.getByRole('button', { name: 'Send reply' }).click();
    await expect(answererPage.getByText('Your reply was sent.')).toBeVisible();
    expect(answererProblems).toEqual([]);

    const memberPage = await (await browser.newContext()).newPage();
    const memberProblems = collectConsoleProblems(memberPage);
    await signInAs(memberPage, 'u-member');
    await memberPage.goto(`/helpdesk?ticket=${ticketId}`);
    const memberDrawer = memberPage.getByRole('dialog', { name: subject });
    await expect(memberDrawer).toContainText('We are on it.');
    await memberDrawer.getByRole('textbox', { name: 'Your reply' }).fill('Thank you.');
    await memberDrawer.getByRole('button', { name: 'Send reply' }).click();
    await expect(memberPage.getByText('Your reply was sent.')).toBeVisible();

    await memberDrawer.getByRole('button', { name: 'Close ticket' }).click();
    await memberPage
      .getByRole('alertdialog', { name: 'Close this ticket?' })
      .getByRole('button', { name: 'Close ticket' })
      .click();
    await expect(memberPage.getByText('The ticket was closed.')).toBeVisible();
    await memberDrawer.getByRole('button', { name: 'Reopen ticket' }).click();
    await expect(memberPage.getByText('The ticket was reopened.')).toBeVisible();
    expect(memberProblems).toEqual([]);
    await closeTicket('u-member', ticketId);
  });

  test('the treasurer is refused the queue', async ({ page }) => {
    const counts = await (await apiAs('u-treasurer')).rpc('queue_counts');
    expect(counts.error?.code).toBe('PT403');
    await signInAs(page, 'u-treasurer');
    await page.goto('/helpdesk/queue');
    await expect(page.getByRole('heading', { level: 1, name: 'Helpdesk queue' })).toHaveCount(0);
  });

  test('the sixth waiting ticket shows the limit message', async ({ page }) => {
    const problems = collectConsoleProblems(page);
    const client = await apiAs('u-parent');
    const listed = await client.rpc('list_tickets', { p_query: { scope: 'mine', status: 'all' } });
    const items = (listed.data as { items: Array<{ id: string; status: string }> }).items;
    for (const item of items.filter((t) => t.status !== 'closed')) {
      await closeTicket('u-parent', item.id);
    }
    const ids: string[] = [];
    for (let i = 0; i < 5; i += 1) ids.push(await raiseTicket('u-parent', uniqueName('Cap')));

    await signInAs(page, 'u-parent');
    await page.goto('/helpdesk');
    await page.getByRole('button', { name: 'New ticket' }).first().click();
    const dialog = page.getByRole('dialog', { name: 'New ticket' });
    await dialog.getByRole('combobox', { name: 'What is it about?' }).click();
    await page.getByRole('option', { name: 'Something else' }).click();
    await dialog.getByRole('textbox', { name: 'Subject' }).fill(uniqueName('One too many'));
    await dialog.getByRole('textbox', { name: 'Message' }).fill('A sixth one.');
    await dialog.getByRole('button', { name: 'Send ticket' }).click();
    await expect(dialog.getByRole('alert')).toContainText('You already have 5 tickets waiting');
    expect(problems.filter((p) => !/\b422\b/.test(p))).toEqual([]);
    for (const id of ids) await closeTicket('u-parent', id);
  });
});
