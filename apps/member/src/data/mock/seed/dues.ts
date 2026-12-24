import type { DuesLedgerRow, DuesState } from '@/data/store';

/**
 * The initial dues ledger (M2f.2): the settings and rates of the owner's decisions (start month January 2027, 8 / 24 / 96 euro
 * from 2027-01-01, reminders at -7, +3, +17 and +31 days, no reminder date until the sysadmin sets it), and an empty ledger.
 * The demo accounts are ledger subjects by themselves (active and senior members of the seed); their charges appear when the
 * clock reaches the start month. The fictional golden cases live in `duesGolden.ts` and are built only by tests.
 */
export function emptyDuesState(): DuesState {
  return {
    settings: {
      startMonth: '2027-01-01',
      generateAheadDays: 14,
      reminderOffsets: [-7, 3, 17, 31],
      remindersFrom: null,
      confirmQ18Retention: false,
      confirmQ21Receipt: false,
    },
    rates: [
      { effectiveFrom: '2027-01-01', monthlyCents: 800, quarterlyCents: 2400, yearlyCents: 9600 },
    ],
    people: [],
    plans: [],
    charges: [],
    payments: [],
    adjustments: [],
    legacy: [],
    receipts: [],
    receiptCounters: {},
    reminders: [],
    sessions: [],
    runs: [],
  };
}

export function seedDues(): DuesLedgerRow[] {
  return [{ id: 'ledger', state: emptyDuesState() }];
}
