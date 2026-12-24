import { randomUUID } from 'node:crypto';

import { expect, test, type Page } from '@playwright/test';
import type { SupabaseClient } from '@supabase/supabase-js';

import {
  sinkCheckoutEvent,
  sinkProviderSessionId,
} from '../../../supabase/functions/_shared/core/providers/payments.ts';
import { signStripePayload } from '../../../supabase/functions/_shared/core/providers/stripe.ts';
import { adminClient } from './support/admin';
import { collectConsoleProblems } from './support/console';
import { persona } from './support/personas';
import { apiAs } from './support/session';
import { signInAs } from './support/signupFlow';
import { stackEnv } from './support/stack';

/**
 * M2f.7 dues on the local full stack, whose functions take card payments through the `sink` provider and whose database
 * flag `payments_provider` is `ready` (render-slot-config.mjs and stack-prepare.mjs, the local test stack only): a member
 * sees the January charges after the daily job, called by hand; a Treasurer records a transfer and the payer's balance
 * drops; a parent pays for the child by card (checkout, a signed webhook, the balance drops, a replay changes nothing); a
 * chapter Treasurer is refused another chapter's rows; an export is audited. The people are the fictional ones of
 * seeds/99_dues.sql. The writes run on the desktop project only, so the two projects never record the same payment.
 */

/** The fake webhook secret of supabase/functions/.env.example, which the local stack's functions run with. */
const WEBHOOK_SECRET = 'whsec_local_only_not_a_secret_0001';
const KALIN = 'd0e50000-0000-4000-8000-000000000109'; // 990109, chapter 1, no account
const NAYDEN = 'd0e50000-0000-4000-8000-000000000120'; // 990120, chapter 2

interface Ledger {
  balances: { current: { balanceCents: number } };
  payments: { id: string; amountCents: number; method: string; state: string }[];
}

interface RpcAnswer {
  data: unknown;
  error: { message: string; code?: string } | null;
}

/** One RPC call with its answer typed as unknown (supabase-js gives `any` for a function it has no types for). */
const call = async (client: SupabaseClient, fn: string, args: Record<string, unknown> = {}) =>
  (await client.rpc(fn, args)) as RpcAnswer;

async function ledgerOf(client: SupabaseClient, fn: string, person: string): Promise<Ledger> {
  const { data, error } = await call(client, fn, { p_person: person });
  if (error) throw new Error(`${fn}: ${error.message}`);
  return data as Ledger;
}

/** A euro amount no other run has used on the same day (the duplicate check compares the amount). */
function oddAmount(): { cents: number; typed: string } {
  const cents = 1000 + Math.floor(Math.random() * 8999);
  return { cents, typed: `${Math.floor(cents / 100)},${String(cents % 100).padStart(2, '0')}` };
}

async function expectNoHorizontalScroll(page: Page) {
  for (const width of [390, 320]) {
    await page.setViewportSize({ width, height: 844 });
    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    );
    expect(overflow, `no horizontal scroll at ${width}px`).toBeLessThanOrEqual(0);
  }
}

test('a member sees the January charges after the daily job, called by hand', async ({ page }) => {
  const problems = collectConsoleProblems(page);
  const { data, error } = await call(adminClient(), 'service_dues_run_daily');
  expect(error).toBeNull();
  expect(data).toMatchObject({ runDate: expect.stringMatching(/^\d{4}-\d{2}-\d{2}$/) });

  await signInAs(page, 'u-member');
  await page.goto('/dues');
  const charges = page.getByRole('table', { name: 'Charges by period' });
  await expect(charges.getByText(/^January 2027/).first()).toBeVisible();
  await expectNoHorizontalScroll(page);
  expect(problems).toEqual([]);
});

test.describe('writes', () => {
  test.skip(({ isMobile }) => isMobile, 'the desktop project records the payments');

  test('a Treasurer records a transfer: the balance drops and the journal lists the receipt', async ({
    page,
  }) => {
    const problems = collectConsoleProblems(page);
    const treasurer = await apiAs('u-treasurer');
    const before = await ledgerOf(treasurer, 'dues_person_ledger', KALIN);
    const amount = oddAmount();

    await signInAs(page, 'u-treasurer');
    await page.goto('/treasury?tab=payments');
    await page.getByRole('main').getByRole('button', { name: 'Record payment' }).click();
    const dialog = page.getByRole('dialog', { name: 'Record a payment' });
    await dialog
      .getByRole('textbox', { name: 'Payment reference (optional)' })
      .fill('DM-990109-2027-04');
    await dialog.getByRole('button', { name: /990109/ }).click();
    await dialog.getByRole('textbox', { name: 'Amount in euro' }).fill(amount.typed);
    await dialog.getByRole('button', { name: 'Record payment' }).click();
    const toast = page.getByText(/^Payment recorded\. Receipt DM-R-\d{4}-\d{6}\.$/);
    await expect(toast).toBeVisible();
    const receipt = /DM-R-\d{4}-\d{6}/.exec((await toast.textContent()) ?? '')?.[0] ?? '';

    const after = await ledgerOf(treasurer, 'dues_person_ledger', KALIN);
    expect(after.balances.current.balanceCents).toBe(
      before.balances.current.balanceCents - amount.cents,
    );
    const journal = page.getByRole('table', { name: 'Payments journal' });
    await expect(journal.getByRole('link', { name: `Receipt ${receipt}` })).toBeVisible();
    expect(problems).toEqual([]);
  });

  test('a parent pays for the child by card through the sink; a replay changes nothing', async ({
    page,
  }) => {
    const problems = collectConsoleProblems(page);
    const child = persona('u-member').id;
    const parent = await apiAs('u-parent');
    const before = await ledgerOf(parent, 'dues_my_overview', child);

    await signInAs(page, 'u-parent');
    await page.goto(`/dues?person=${child}`);
    const main = page.getByRole('main');
    await expect(main.getByRole('heading', { name: 'By card' })).toBeVisible();
    const ahead = main.getByLabel('Also pay ahead');
    if (await ahead.isVisible()) await ahead.selectOption('1');
    const prepared = page.waitForResponse(
      (r) => r.url().includes('/rest/v1/rpc/dues_checkout_prepare') && r.ok(),
    );
    const started = page.waitForResponse(
      (r) => r.url().includes('/functions/v1/payment-checkout') && r.request().method() === 'POST',
    );
    await main.getByRole('button', { name: /by card$/ }).click();
    const session = (await (await prepared).json()) as { sessionId: string; amountCents: number };
    expect((await started).status()).toBe(200);
    // The sink's "hosted page" is the app's own return page.
    await expect(page.getByText(/^Payment received\./)).toBeVisible();

    const event = sinkCheckoutEvent({
      eventId: `evt_e2e_${randomUUID().replace(/-/g, '')}`,
      providerSessionId: sinkProviderSessionId(session.sessionId),
      amountCents: session.amountCents,
    });
    const deliver = async () => {
      const response = await fetch(`${stackEnv().SUPABASE_URL}/functions/v1/payment-webhook`, {
        method: 'POST',
        headers: {
          apikey: stackEnv().SUPABASE_ANON_KEY,
          'content-type': 'application/json',
          'stripe-signature': await signStripePayload(WEBHOOK_SECRET, event, Date.now()),
        },
        body: event,
      });
      expect(response.status).toBe(200);
      expect(await response.json()).toEqual({ received: true });
    };

    await deliver();
    const after = await ledgerOf(parent, 'dues_my_overview', child);
    expect(after.balances.current.balanceCents).toBe(
      before.balances.current.balanceCents - session.amountCents,
    );
    expect(after.payments.length).toBe(before.payments.length + 1);
    expect(after.payments.some((p) => p.method === 'stripe' && p.state === 'valid')).toBe(true);

    await deliver();
    const replayed = await ledgerOf(parent, 'dues_my_overview', child);
    expect(replayed.balances.current.balanceCents).toBe(after.balances.current.balanceCents);
    expect(replayed.payments.length).toBe(after.payments.length);
    expect(problems).toEqual([]);
  });

  test('an export of payments is audited', async ({ page }) => {
    const problems = collectConsoleProblems(page);
    const admin = await apiAs('u-admin');
    const exports = async () => {
      const { data, error } = await call(admin, 'audit_list', {
        p_query: { action: 'dues.exported', actorId: persona('u-treasurer').id, pageSize: 1 },
      });
      expect(error).toBeNull();
      return (data as { total: number }).total;
    };
    const before = await exports();

    await signInAs(page, 'u-treasurer');
    await page.goto('/treasury?tab=payments');
    await page.getByRole('button', { name: 'Payments (CSV)' }).click();
    const confirm = page.getByRole('alertdialog', { name: 'Export payments?' });
    await expect(confirm.getByText('The export is recorded in the audit log.')).toBeVisible();
    const download = page.waitForEvent('download');
    await confirm.getByRole('button', { name: 'Export' }).click();
    expect((await download).suggestedFilename()).toMatch(/^dues-payments-\d{4}-\d{2}-\d{2}\.csv$/);
    expect(await exports()).toBe(before + 1);
    expect(problems).toEqual([]);
  });
});

test('a chapter Treasurer is refused the rows of another chapter', async ({ page }) => {
  const problems = collectConsoleProblems(page);
  const treasurer = await apiAs('u-treasurer');
  // The tables are closed to the API (no grant): the rows are read through the dues functions only.
  const { data: rows, error: closed } = await treasurer
    .from('dues_payments')
    .select('id')
    .eq('person_id', NAYDEN);
  expect(closed !== null || (rows ?? []).length === 0).toBe(true);
  // The sysadmin reads that person; the chapter Treasurer gets "not found" and no journal row of that chapter.
  const admin = await ledgerOf(await apiAs('u-admin'), 'dues_person_ledger', NAYDEN);
  expect(admin.payments.length).toBeGreaterThan(0);
  const { error } = await call(treasurer, 'dues_person_ledger', { p_person: NAYDEN });
  expect(error?.code).toBe('PT404');
  const { data: journal } = await call(treasurer, 'dues_payments_list');
  expect(
    (journal as { items: { demId: string | null }[] }).items.some((r) => r.demId === '990120'),
  ).toBe(false);

  await signInAs(page, 'u-treasurer');
  await page.goto('/treasury?tab=payments');
  const table = page.getByRole('table', { name: 'Payments journal' });
  await expect(table.getByText('Kalin Lazarov').first()).toBeVisible();
  await expect(table.getByText('Nayden Ozhekov')).toHaveCount(0);
  expect(problems).toEqual([]);
});
