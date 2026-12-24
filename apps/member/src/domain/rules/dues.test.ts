import { describe, expect, it } from 'vitest';

import { FOUNDATION_PAYMENT_DETAILS } from '@/config/foundation';

import type { DuesRates } from '../types/dues';
import {
  addDays,
  addMonths,
  allocate,
  bankReference,
  chargeAmount,
  chargeableMonths,
  ibanGroups,
  isOverdue,
  isValidIban,
  lastChargeableMonth,
  nextCharges,
  parseBankReference,
  periodFor,
  rateFor,
  receiptNumberPattern,
  reminderStages,
  type NextChargesInput,
} from './dues';

const RATES: DuesRates[] = [
  { effectiveFrom: '2027-01-01', monthlyCents: 800, quarterlyCents: 2400, yearlyCents: 9600 },
  { effectiveFrom: '2027-04-01', monthlyCents: 1000, quarterlyCents: 3000, yearlyCents: 12000 },
];

describe('periods (R2)', () => {
  it('a month, its quarter and its year', () => {
    expect(periodFor('monthly', '2027-02-17')).toEqual({
      periodStart: '2027-02-01',
      periodEnd: '2027-02-28',
      months: 1,
    });
    expect(periodFor('quarterly', '2027-05-09')).toEqual({
      periodStart: '2027-04-01',
      periodEnd: '2027-06-30',
      months: 3,
    });
    expect(periodFor('quarterly', '2027-12-31')).toEqual({
      periodStart: '2027-10-01',
      periodEnd: '2027-12-31',
      months: 3,
    });
    expect(periodFor('yearly', '2027-07-01')).toEqual({
      periodStart: '2027-01-01',
      periodEnd: '2027-12-31',
      months: 12,
    });
  });
  it('a leap February', () => {
    expect(periodFor('monthly', '2028-02-10').periodEnd).toBe('2028-02-29');
  });
  it('month arithmetic crosses years both ways', () => {
    expect(addMonths('2027-11-01', 3)).toBe('2028-02-01');
    expect(addMonths('2027-01-01', -1)).toBe('2026-12-01');
    expect(addDays('2027-02-28', 1)).toBe('2027-03-01');
  });
});

describe('who owes until when (R3)', () => {
  it('the month of the 21st birthday is the last one', () => {
    expect(lastChargeableMonth('2006-01-15')).toBe('2027-01-01');
    expect(lastChargeableMonth('2006-01-01')).toBe('2027-01-01');
    expect(lastChargeableMonth('2006-12-31')).toBe('2027-12-01');
  });
  it('29 February turns 21 on 1 March of a common year', () => {
    expect(lastChargeableMonth('2008-02-29')).toBe('2029-03-01');
    expect(lastChargeableMonth('2004-02-29')).toBe('2025-03-01');
    expect(lastChargeableMonth('2000-02-29')).toBe('2021-03-01');
  });
  it('an unknown birth date ends nothing', () => {
    expect(lastChargeableMonth(null)).toBeNull();
    expect(chargeableMonths(null, null, '2027-01-01', 12)).toBe(12);
  });
  it('counts the months of a period up to the 21st-birthday month', () => {
    expect(chargeableMonths('2006-01-15', null, '2027-01-01', 3)).toBe(1);
    expect(chargeableMonths('2006-02-15', null, '2027-01-01', 3)).toBe(2);
    expect(chargeableMonths('2006-03-15', null, '2027-01-01', 3)).toBe(3);
    expect(chargeableMonths('2006-12-15', null, '2027-01-01', 12)).toBe(12);
    expect(chargeableMonths('2006-01-15', null, '2027-02-01', 1)).toBe(0);
  });
  it('a member who joined later owes from the month of joining', () => {
    expect(chargeableMonths(null, '2027-03-20', '2027-01-01', 12)).toBe(10);
  });
});

describe('amounts (R4)', () => {
  const rate = RATES[0] as DuesRates;
  it('whole periods are the list price', () => {
    expect(chargeAmount(rate, 'monthly', 1)).toBe(800);
    expect(chargeAmount(rate, 'quarterly', 3)).toBe(2400);
    expect(chargeAmount(rate, 'yearly', 12)).toBe(9600);
  });
  it('part periods are prorated', () => {
    expect(chargeAmount(rate, 'quarterly', 1)).toBe(800);
    expect(chargeAmount(rate, 'yearly', 5)).toBe(4000);
    expect(chargeAmount(rate, 'quarterly', 0)).toBe(0);
  });
  it('a half rounds up and a third rounds down', () => {
    expect(chargeAmount({ ...rate, quarterlyCents: 100 }, 'quarterly', 1)).toBe(33);
    expect(chargeAmount({ ...rate, quarterlyCents: 100 }, 'quarterly', 2)).toBe(67);
    expect(chargeAmount({ ...rate, monthlyCents: 1 }, 'monthly', 1)).toBe(1);
    expect(chargeAmount({ ...rate, yearlyCents: 1 }, 'yearly', 6)).toBe(1);
    expect(chargeAmount({ ...rate, yearlyCents: 1 }, 'yearly', 5)).toBe(0);
  });
  it('is always a whole number of cents (every rate, cadence and month count)', () => {
    for (const cents of [0, 1, 7, 99, 800, 2399, 9600, 12345]) {
      for (const cadence of ['monthly', 'quarterly', 'yearly'] as const) {
        const months = cadence === 'monthly' ? 1 : cadence === 'quarterly' ? 3 : 12;
        for (let m = 0; m <= months; m += 1) {
          const value = chargeAmount(
            { ...rate, monthlyCents: cents, quarterlyCents: cents, yearlyCents: cents },
            cadence,
            m,
          );
          expect(Number.isInteger(value)).toBe(true);
          expect(value).toBeGreaterThanOrEqual(0);
          expect(value).toBeLessThanOrEqual(cents);
        }
      }
    }
  });
  it('picks the rate in force on a date', () => {
    expect(rateFor(RATES, '2027-03-31')?.monthlyCents).toBe(800);
    expect(rateFor(RATES, '2027-04-01')?.monthlyCents).toBe(1000);
    expect(rateFor(RATES, '2026-12-31')).toBeNull();
  });
});

describe('the next charges (R2, R5)', () => {
  const base: NextChargesInput = {
    person: { demId: '990101', birthDate: '2008-05-05', memberType: 'active', status: 'active' },
    plans: [],
    rates: RATES,
    charged: [],
    startMonth: '2027-01-01',
    generateAheadDays: 14,
  };
  it('a monthly payer gets the month, and the next one two weeks ahead', () => {
    expect(nextCharges(base, '2027-01-05').map((c) => c.periodStart)).toEqual(['2027-01-01']);
    expect(nextCharges(base, '2027-01-28').map((c) => c.periodStart)).toEqual([
      '2027-01-01',
      '2027-02-01',
    ]);
  });
  it('nothing before the start month, even asOf the month before', () => {
    expect(nextCharges(base, '2026-12-10')).toEqual([]);
    expect(nextCharges(base, '2026-12-20').map((c) => c.periodStart)).toEqual(['2027-01-01']);
  });
  it('is repeatable: what is charged is not charged again', () => {
    const charged = nextCharges(base, '2027-01-05');
    expect(nextCharges({ ...base, charged }, '2027-01-05')).toEqual([]);
  });
  it('a quarterly plan charges the quarter from its first month and bridges before it', () => {
    const plans = [{ cadence: 'quarterly' as const, effectiveFrom: '2027-02-01' }];
    const out = nextCharges({ ...base, plans }, '2027-03-10');
    expect(out.map((c) => [c.cadence, c.periodStart, c.periodEnd, c.amountCents])).toEqual([
      ['monthly', '2027-01-01', '2027-01-31', 800],
      ['monthly', '2027-02-01', '2027-02-28', 800],
      ['monthly', '2027-03-01', '2027-03-31', 800],
    ]);
    const later = nextCharges({ ...base, plans, charged: out }, '2027-03-25');
    expect(later.map((c) => [c.cadence, c.periodStart, c.periodEnd, c.amountCents])).toEqual([
      ['quarterly', '2027-04-01', '2027-06-30', 3000],
    ]);
  });
  it('a yearly plan from the start charges the year', () => {
    const out = nextCharges(
      { ...base, plans: [{ cadence: 'yearly', effectiveFrom: '2027-01-01' }] },
      '2027-01-05',
    );
    expect(out).toHaveLength(1);
    expect(out[0]).toMatchObject({
      cadence: 'yearly',
      periodEnd: '2027-12-31',
      amountCents: 9600,
      monthsCharged: 12,
    });
  });
  it('a quarter that straddles the 21st birthday is prorated', () => {
    const person = { ...base.person, birthDate: '2006-01-15' };
    const out = nextCharges(
      { ...base, person, plans: [{ cadence: 'quarterly', effectiveFrom: '2027-01-01' }] },
      '2027-01-05',
    );
    expect(out).toHaveLength(1);
    expect(out[0]).toMatchObject({
      cadence: 'quarterly',
      periodEnd: '2027-03-31',
      monthsCharged: 1,
      amountCents: 800,
    });
  });
  it('stops after the month of the 21st birthday', () => {
    const person = { ...base.person, birthDate: '2006-01-15' };
    expect(nextCharges({ ...base, person }, '2027-01-25').map((c) => c.periodStart)).toEqual([
      '2027-01-01',
    ]);
  });
  it('a person who owes nothing, has no DeM ID or is not active is not charged', () => {
    expect(
      nextCharges({ ...base, person: { ...base.person, memberType: 'advisor' } }, '2027-01-05'),
    ).toEqual([]);
    expect(
      nextCharges(
        { ...base, person: { ...base.person, memberType: 'senior', birthDate: null } },
        '2027-01-05',
      ),
    ).toEqual([]);
    expect(nextCharges({ ...base, person: { ...base.person, demId: null } }, '2027-01-05')).toEqual(
      [],
    );
    expect(
      nextCharges({ ...base, person: { ...base.person, status: 'suspended' } }, '2027-01-05'),
    ).toEqual([]);
  });
  it('a senior with a birth date still owes until the birthday month', () => {
    const person = { ...base.person, memberType: 'senior' as const, birthDate: '2006-01-15' };
    expect(nextCharges({ ...base, person }, '2027-01-05')).toHaveLength(1);
  });
  it('the rate of the month is the rate charged', () => {
    const out = nextCharges({ ...base, startMonth: '2027-04-01' }, '2027-04-02');
    expect(out[0]?.amountCents).toBe(1000);
  });
  it('a member who joined mid-year is charged from the month of joining', () => {
    const person = { ...base.person, activeFrom: '2027-03-20' };
    expect(nextCharges({ ...base, person }, '2027-03-25')[0]?.periodStart).toBe('2027-03-01');
  });
});

describe('allocation (R6) and overdue (R7)', () => {
  const charges = [
    { id: 'b', dueDate: '2027-02-01', periodStart: '2027-02-01', amountCents: 800 },
    { id: 'a', dueDate: '2027-01-01', periodStart: '2027-01-01', amountCents: 800 },
    { id: 'c', dueDate: '2027-03-01', periodStart: '2027-03-01', amountCents: 800 },
  ];
  it('pays the oldest first', () => {
    const { allocations, creditCents } = allocate(charges, [1000], []);
    expect(allocations.map((x) => [x.id, x.paidCents, x.outstandingCents])).toEqual([
      ['a', 800, 0],
      ['b', 200, 600],
      ['c', 0, 800],
    ]);
    expect(creditCents).toBe(0);
  });
  it('what is left over is credit', () => {
    expect(allocate(charges, [5000], []).creditCents).toBe(2600);
  });
  it('adjustments lower or raise the pool', () => {
    expect(allocate(charges, [800], [-800]).allocations.map((x) => x.paidCents)).toEqual([
      800, 800, 0,
    ]);
    expect(allocate(charges, [800], [800]).allocations.map((x) => x.paidCents)).toEqual([0, 0, 0]);
  });
  it('nothing paid, nothing allocated', () => {
    expect(allocate(charges, [], []).allocations.every((x) => x.paidCents === 0)).toBe(true);
  });
  it('overdue from the day after the later of the due date and the reminder start', () => {
    const charge = { dueDate: '2027-01-01' };
    expect(isOverdue(charge, 800, null, '2027-06-01')).toBe(false);
    expect(isOverdue(charge, 800, '2027-02-01', '2027-02-01')).toBe(false);
    expect(isOverdue(charge, 800, '2027-02-01', '2027-02-02')).toBe(true);
    expect(isOverdue(charge, 0, '2027-02-01', '2027-06-01')).toBe(false);
    expect(isOverdue({ dueDate: '2027-03-01' }, 800, '2027-02-01', '2027-03-01')).toBe(false);
    expect(isOverdue({ dueDate: '2027-03-01' }, 800, '2027-02-01', '2027-03-02')).toBe(true);
  });
});

describe('reminder stages (R8)', () => {
  const offsets = [-7, 3, 17, 31];
  const charge = { dueDate: '2027-03-01' };
  it('nothing before the reminders start', () => {
    expect(reminderStages(charge, offsets, null, [], '2027-04-01')).toEqual({ due: [], top: null });
    expect(reminderStages(charge, offsets, '2027-05-01', [], '2027-04-01')).toEqual({
      due: [],
      top: null,
    });
  });
  it('the stage before the due date, on the day', () => {
    expect(reminderStages(charge, offsets, '2027-01-01', [], '2027-02-22')).toEqual({
      due: [1],
      top: 1,
    });
    expect(reminderStages(charge, offsets, '2027-01-01', [], '2027-02-21')).toEqual({
      due: [],
      top: null,
    });
  });
  it('sent stages are not sent again', () => {
    expect(reminderStages(charge, offsets, '2027-01-01', [1], '2027-03-04')).toEqual({
      due: [2],
      top: 2,
    });
    expect(reminderStages(charge, offsets, '2027-01-01', [1, 2], '2027-03-04')).toEqual({
      due: [],
      top: null,
    });
  });
  it('missed stages collapse to the latest one', () => {
    expect(reminderStages(charge, offsets, '2027-04-10', [], '2027-04-10')).toEqual({
      due: [1, 2, 3, 4],
      top: 4,
    });
  });
});

describe('references (R9)', () => {
  it('builds the reference of the first month, or the old debts', () => {
    expect(bankReference('990101', '2027-01-01')).toBe('DM-990101-2027-01');
    expect(bankReference('990101', '2027-04-01')).toBe('DM-990101-2027-04');
    expect(bankReference('990101', null)).toBe('DM-990101-OLD');
  });
  it('reads references as people type them', () => {
    expect(parseBankReference('DM-990101-2027-01')).toEqual({
      demId: '990101',
      month: '2027-01-01',
      old: false,
    });
    expect(parseBankReference('  dm-990101-2027-01 ')).toEqual({
      demId: '990101',
      month: '2027-01-01',
      old: false,
    });
    expect(parseBankReference('DM 990101 - 2027 - 01')).toEqual({
      demId: '990101',
      month: '2027-01-01',
      old: false,
    });
    expect(parseBankReference('DM-990101-OLD')).toEqual({
      demId: '990101',
      month: null,
      old: true,
    });
    expect(parseBankReference('dm-990101-old')).toEqual({
      demId: '990101',
      month: null,
      old: true,
    });
    expect(parseBankReference('DM–990101–2027–01')?.demId).toBe('990101');
  });
  it('refuses what is not a reference', () => {
    for (const text of [
      '',
      'hello',
      'DM-99-2027-01',
      'DM-12345678901-2027-01',
      'DM-990101-2027-13',
      'DM-990101-2027',
      'XX-990101-2027-01',
      'DM-990101-2027-01 extra',
    ]) {
      expect(parseBankReference(text)).toBeNull();
    }
  });
  it('a built reference reads back', () => {
    expect(parseBankReference(bankReference('123456', '2028-11-01'))).toEqual({
      demId: '123456',
      month: '2028-11-01',
      old: false,
    });
  });
});

describe('IBAN and receipt numbers', () => {
  it('groups in fours', () => {
    const iban = FOUNDATION_PAYMENT_DETAILS.iban;
    expect(ibanGroups(iban)).toBe(iban.replace(/(.{4})/g, '$1 ').trim());
    expect(ibanGroups(ibanGroups(iban))).toBe(ibanGroups(iban));
    expect(ibanGroups('GB82WEST12345698765432')).toBe('GB82 WEST 1234 5698 7654 32');
  });
  it('checks the mod 97 rule', () => {
    const iban = FOUNDATION_PAYMENT_DETAILS.iban;
    expect(isValidIban(iban)).toBe(true);
    expect(isValidIban(ibanGroups(iban).toLowerCase())).toBe(true);
    expect(isValidIban('GB82WEST12345698765432')).toBe(true);
    expect(isValidIban(iban.slice(0, -1) + String((Number(iban.at(-1)) + 1) % 10))).toBe(false);
    expect(isValidIban('BG89' + iban.slice(4))).toBe(false);
    expect(isValidIban('')).toBe(false);
    expect(isValidIban('12345')).toBe(false);
  });
  it('the receipt number format', () => {
    expect(receiptNumberPattern.test('DM-R-2027-000001')).toBe(true);
    expect(receiptNumberPattern.test('DM-R-2027-1')).toBe(false);
    expect(receiptNumberPattern.test('DM-R-27-000001')).toBe(false);
  });
});
