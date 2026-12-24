import { describe, expect, it } from 'vitest';

import {
  adjustSchema,
  centsToEuroText,
  duesMembersQuerySchema,
  euroAmountSchema,
  parseEuroToCents,
  planSchema,
  ratesSchema,
  recordPaymentSchema,
  settingsSchema,
  voidReasonSchema,
} from './dues';

describe('euro amounts without floats', () => {
  it('reads comma and point alike', () => {
    expect(parseEuroToCents('8,50')).toBe(850);
    expect(parseEuroToCents('8.50')).toBe(850);
    expect(parseEuroToCents('8')).toBe(800);
    expect(parseEuroToCents('8,5')).toBe(850);
    expect(parseEuroToCents('0,05')).toBe(5);
    expect(parseEuroToCents(' 24,00 € ')).toBe(2400);
    expect(parseEuroToCents('1 234,56')).toBe(123456);
  });
  it('is exact where floats are not (0.1 + 0.2 style inputs)', () => {
    expect(parseEuroToCents('0,29')).toBe(29);
    expect(parseEuroToCents('1,15')).toBe(115);
    expect(parseEuroToCents('4,35')).toBe(435);
  });
  it('refuses more than two decimals and anything that is not an amount', () => {
    for (const text of ['8,505', '8.001', '', 'abc', '-5', '8,', ',50', '8,50,1', '1e3', '٣']) {
      expect(parseEuroToCents(text), text).toBeNull();
    }
  });
  it('turns cents back into the input text', () => {
    expect(centsToEuroText(850)).toBe('8,50');
    expect(centsToEuroText(5)).toBe('0,05');
    expect(centsToEuroText(-2600)).toBe('-26,00');
    expect(parseEuroToCents(centsToEuroText(123456))).toBe(123456);
  });
  it('the amount field is positive and bounded', () => {
    expect(euroAmountSchema.safeParse('8,50')).toMatchObject({ success: true, data: 850 });
    expect(euroAmountSchema.safeParse('0').success).toBe(false);
    expect(euroAmountSchema.safeParse('999999').success).toBe(false);
    expect(euroAmountSchema.safeParse('8,505').success).toBe(false);
  });
});

describe('command schemas', () => {
  const payment = {
    person: 'p1',
    ledger: 'current',
    method: 'cash',
    amountCents: 850,
    receivedOn: '2027-01-09',
  };
  it('record payment', () => {
    expect(recordPaymentSchema.safeParse(payment).success).toBe(true);
    expect(recordPaymentSchema.safeParse({ ...payment, method: 'stripe' }).success).toBe(false);
    expect(recordPaymentSchema.safeParse({ ...payment, amountCents: 0 }).success).toBe(false);
    expect(recordPaymentSchema.safeParse({ ...payment, amountCents: 8.5 }).success).toBe(false);
    expect(recordPaymentSchema.safeParse({ ...payment, receivedOn: '09.01.2027' }).success).toBe(
      false,
    );
    expect(recordPaymentSchema.safeParse({ ...payment, note: 'x'.repeat(201) }).success).toBe(
      false,
    );
  });
  it('adjust: the sign follows the kind', () => {
    const base = { person: 'p1', ledger: 'current', reasonCode: 'hardship' };
    expect(adjustSchema.safeParse({ ...base, kind: 'waiver', deltaCents: -100 }).success).toBe(
      true,
    );
    expect(adjustSchema.safeParse({ ...base, kind: 'waiver', deltaCents: 100 }).success).toBe(
      false,
    );
    expect(adjustSchema.safeParse({ ...base, kind: 'refund', deltaCents: 100 }).success).toBe(true);
    expect(adjustSchema.safeParse({ ...base, kind: 'refund', deltaCents: -100 }).success).toBe(
      false,
    );
    expect(adjustSchema.safeParse({ ...base, kind: 'correction', deltaCents: 0 }).success).toBe(
      false,
    );
    expect(
      adjustSchema.safeParse({ ...base, kind: 'correction', deltaCents: 5, reasonCode: 'Bad Code' })
        .success,
    ).toBe(false);
  });
  it('rates and settings', () => {
    const rate = {
      effectiveFrom: '2027-04-01',
      monthlyCents: 1000,
      quarterlyCents: 3000,
      yearlyCents: 12000,
    };
    expect(ratesSchema.safeParse(rate).success).toBe(true);
    expect(ratesSchema.safeParse({ ...rate, effectiveFrom: '2027-04-15' }).success).toBe(false);
    expect(ratesSchema.safeParse({ ...rate, monthlyCents: -1 }).success).toBe(false);
    expect(settingsSchema.safeParse({ generateAheadDays: 14 }).success).toBe(true);
    expect(settingsSchema.safeParse({}).success).toBe(false);
    expect(settingsSchema.safeParse({ generateAheadDays: 61 }).success).toBe(false);
    expect(settingsSchema.safeParse({ reminderOffsets: [] }).success).toBe(false);
    expect(settingsSchema.safeParse({ remindersFrom: null }).success).toBe(true);
  });
  it('plan, member query and void reason', () => {
    expect(planSchema.safeParse({ cadence: 'quarterly' }).success).toBe(true);
    expect(planSchema.safeParse({ cadence: 'weekly' }).success).toBe(false);
    expect(
      duesMembersQuerySchema.safeParse({ state: 'arrears', q: '9901', limit: 25 }).success,
    ).toBe(true);
    expect(duesMembersQuerySchema.safeParse({ state: 'bogus' }).success).toBe(false);
    expect(voidReasonSchema.safeParse('entered twice').success).toBe(true);
    expect(voidReasonSchema.safeParse('no').success).toBe(false);
  });
});
