import { describe, expect, it } from 'vitest';

import {
  duesCheckoutSchema,
  duesPaymentSchema,
  duesPaymentsListSchema,
  duesSettingsSchema,
} from '@db/contracts/dues';

import { ApiUnavailableError, ConflictError, NotFoundError } from '@/data/errors';
import { withRequestId } from '@/data/requestId';
import { DB_LIMITS } from '@/domain/limits';

import { createFakeSupabase, fail } from '../testing/fakeClient';
import { contractFixture, uuid } from '../testing/fixtures';
import { createSupabaseDuesRepository } from './duesRepository';

const PERSON = uuid(501);
const PAYMENT = uuid(601);
const SESSION = uuid(701);

const payment = contractFixture(duesPaymentSchema, {
  id: PAYMENT,
  note: null,
  state: 'valid',
  ledger: 'current',
  method: 'bank_transfer',
  reference: 'DM-990109-2027-01',
  receivedOn: '2027-01-10',
  amountCents: 1234,
  receiptState: 'valid',
  receiptNumber: 'DM-R-2027-000007',
});

const journal = contractFixture(duesPaymentsListSchema, {
  items: [
    {
      id: PAYMENT,
      personId: PERSON,
      displayName: { en: 'Kalin Lazarov', bg: 'Калин Лазаров' },
      demId: '990109',
      chapterId: uuid(100),
      chapterName: { en: 'One', bg: 'Първа' },
      ledger: 'current',
      method: 'bank_transfer',
      amountCents: 1234,
      receivedOn: '2027-01-10',
      reference: null,
      state: 'valid',
      receiptNumber: 'DM-R-2027-000007',
      receiptState: 'valid',
      recordedAt: '2027-01-10T09:00:00.000Z',
    },
  ],
  total: 1,
  validCents: { current: 1234, legacy: 0 },
});

const settings = contractFixture(duesSettingsSchema, {
  startMonth: '2027-01-01',
  generateAheadDays: 14,
  reminderOffsets: [-7, 3, 17, 31],
  remindersFrom: null,
  confirmQ18Retention: false,
  confirmQ21Receipt: false,
});

describe('dues adapter', () => {
  it('records a payment as an audited call with the request id last', async () => {
    const fake = createFakeSupabase({ rpc: { dues_record_payment: payment } });
    const dues = createSupabaseDuesRepository(fake.deps);
    const answer = await withRequestId(uuid(900), () =>
      dues.recordPayment({
        person: PERSON,
        ledger: 'current',
        method: 'bank_transfer',
        amountCents: 1234,
        receivedOn: '2027-01-10',
        reference: '  DM-990109-2027-01 ',
        note: ' ',
      }),
    );
    expect(answer).toEqual(payment);
    expect(fake.rpcCalls('dues_record_payment')[0]?.args).toEqual({
      p_person: PERSON,
      p_ledger: 'current',
      p_method: 'bank_transfer',
      p_amount_cents: 1234,
      p_received_on: '2027-01-10',
      p_reference: 'DM-990109-2027-01',
      p_note: null,
      p_confirm_duplicate: false,
      p_request_id: uuid(900),
    });
  });

  it('maps a possible duplicate to a conflict with its key', async () => {
    const fake = createFakeSupabase({
      rpc: {
        dues_record_payment: fail({
          code: 'PT409',
          message: 'dues.errors.duplicatePayment',
          details: null,
          hint: null,
        }),
      },
    });
    const error = await createSupabaseDuesRepository(fake.deps)
      .recordPayment({
        person: PERSON,
        ledger: 'current',
        method: 'cash',
        amountCents: 100,
        receivedOn: '2027-01-10',
      })
      .catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ConflictError);
    expect((error as ConflictError).message).toContain('dues.errors.duplicatePayment');
  });

  it('answers an id that is not a uuid as not found, without a call', async () => {
    const fake = createFakeSupabase();
    const dues = createSupabaseDuesRepository(fake.deps);
    await expect(dues.personLedger('u-member')).rejects.toBeInstanceOf(NotFoundError);
    await expect(dues.receipt('p-1')).rejects.toBeInstanceOf(NotFoundError);
    await expect(dues.myOverview('nobody')).rejects.toBeInstanceOf(NotFoundError);
    await expect(dues.startCheckout('s-1')).rejects.toBeInstanceOf(NotFoundError);
    expect(fake.calls).toEqual([]);
  });

  it('caps the journal page and sends only the filters given', async () => {
    const fake = createFakeSupabase({ rpc: { dues_payments_list: journal } });
    const answer = await createSupabaseDuesRepository(fake.deps).listPayments({
      method: 'bank_transfer',
      from: '2027-01-01',
      limit: 10_000,
    });
    expect(answer.validCents).toEqual({ current: 1234, legacy: 0 });
    expect(fake.rpcCalls('dues_payments_list')[0]?.args).toEqual({
      p_filter: { from: '2027-01-01', method: 'bank_transfer' },
      p_limit: DB_LIMITS.DUES_PAGE_MAX,
      p_offset: 0,
    });
  });

  it('asks the members table for the old debts on the server', async () => {
    const fake = createFakeSupabase({ rpc: { dues_members: { items: [], total: 0 } } });
    await createSupabaseDuesRepository(fake.deps).members({ state: 'legacy', q: ' ', offset: 50 });
    expect(fake.rpcCalls('dues_members')[0]?.args).toEqual({
      p_filter: { state: 'legacy' },
      p_limit: DB_LIMITS.DUES_PAGE_MAX,
      p_offset: 50,
    });
  });

  it('clears the start of reminders with an explicit null and drops the keys not given', async () => {
    const fake = createFakeSupabase({ rpc: { dues_set_settings: settings } });
    await createSupabaseDuesRepository(fake.deps).setSettings({
      remindersFrom: null,
      generateAheadDays: undefined,
    });
    const args = fake.rpcCalls('dues_set_settings')[0]?.args;
    expect(args?.p_settings).toEqual({ remindersFrom: null });
    expect(args).toHaveProperty('p_request_id');
  });

  it('exports without a request id (the export is audited on the server, never retried)', async () => {
    const fake = createFakeSupabase({
      rpc: { dues_export: { kind: 'balances', rows: [{ demId: '990101', balanceCents: 800 }] } },
    });
    await createSupabaseDuesRepository(fake.deps).exportRows('balances', { chapterId: uuid(100) });
    expect(fake.rpcCalls('dues_export')[0]?.args).toEqual({
      p_kind: 'balances',
      p_filter: { chapterId: uuid(100) },
    });
  });

  it('prepares a card payment in SQL and sends only the session id to the checkout function', async () => {
    const prepared = contractFixture(duesCheckoutSchema, {
      sessionId: SESSION,
      amountCents: 800,
      currency: 'EUR',
      reference: 'DM-990101-2027-01',
      aheadMonths: 0,
    });
    const bodies: unknown[] = [];
    const fake = createFakeSupabase({
      rpc: { dues_checkout_prepare: prepared },
      functions: {
        'payment-checkout': (body) => {
          bodies.push(body);
          return { url: 'https://checkout.example.org/c/pay' };
        },
      },
    });
    const dues = createSupabaseDuesRepository(fake.deps);
    const session = await dues.checkoutPrepare(undefined, 'current', 0);
    expect(fake.rpcCalls('dues_checkout_prepare')[0]?.args).toMatchObject({
      p_person: null,
      p_ledger: 'current',
      p_ahead_months: 0,
    });
    expect(await dues.startCheckout(session.sessionId)).toEqual({
      url: 'https://checkout.example.org/c/pay',
    });
    expect(bodies).toEqual([{ sessionId: SESSION }]);
  });

  it('says the card payment is not connected when the functions are off', async () => {
    const fake = createFakeSupabase({ env: { functionsEnabled: false } });
    await expect(
      createSupabaseDuesRepository(fake.deps).startCheckout(SESSION),
    ).rejects.toBeInstanceOf(ApiUnavailableError);
  });
});
