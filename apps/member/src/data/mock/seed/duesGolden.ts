import type { DuesState } from '@/data/store';
import type { ID } from '@/domain';
import { legacyCents } from '@/domain/rules/dues';
import type { LegacyCurrency, LegacyKind } from '@/domain/types/dues';

import { applyPayment, loadState, resolveSubject, storeState } from '../services/dues';
import { runDailyFor } from '../services/duesRun';

/**
 * The golden dues case (M2f.2): the fictional people of `supabase/seeds/99_dues.sql`, with the same DeM IDs (990101 to
 * 990111, 990120, 990130), plans, payments and old ledger, so the mock and SQL give the same charges and balances
 * (`supabase/fixtures/dues.golden.json`). Built only by tests: call it with the clock at 2027-01-10. No real person, no real
 * amount.
 */

const P = (n: string) => `dgold-${n}`;

interface GoldPerson {
  n: string;
  type: 'active' | 'senior' | 'advisor';
  birth: string | null;
  first: [string, string];
  last: [string, string];
  chapter: 0 | 1;
  demId?: string | null;
}

const PEOPLE: GoldPerson[] = [
  {
    n: '990101',
    type: 'active',
    birth: '2007-01-15',
    first: ['Asen', 'Асен'],
    last: ['Mirchev', 'Мирчев'],
    chapter: 0,
  },
  {
    n: '990102',
    type: 'active',
    birth: '2009-01-15',
    first: ['Boyan', 'Боян'],
    last: ['Penchev', 'Пенчев'],
    chapter: 0,
  },
  {
    n: '990103',
    type: 'active',
    birth: '2006-01-15',
    first: ['Vasil', 'Васил'],
    last: ['Rangelov', 'Рангелов'],
    chapter: 0,
  },
  {
    n: '990104',
    type: 'active',
    birth: '2009-05-05',
    first: ['Georgi', 'Георги'],
    last: ['Slavov', 'Славов'],
    chapter: 0,
  },
  {
    n: '990105',
    type: 'active',
    birth: null,
    first: ['Dimo', 'Димо'],
    last: ['Tanev', 'Танев'],
    chapter: 0,
  },
  {
    n: '990106',
    type: 'active',
    birth: '2007-01-15',
    first: ['Emil', 'Емил'],
    last: ['Uzunov', 'Узунов'],
    chapter: 0,
  },
  {
    n: '990107',
    type: 'senior',
    birth: '2002-01-15',
    first: ['Zhelyo', 'Желю'],
    last: ['Filipov', 'Филипов'],
    chapter: 0,
  },
  {
    n: '990108',
    type: 'advisor',
    birth: '1980-03-03',
    first: ['Ivo', 'Иво'],
    last: ['Hristov', 'Христов'],
    chapter: 0,
  },
  {
    n: '990109',
    type: 'active',
    birth: '2008-08-08',
    first: ['Kalin', 'Калин'],
    last: ['Lazarov', 'Лазаров'],
    chapter: 0,
  },
  {
    n: '990110',
    type: 'senior',
    birth: '2003-02-02',
    first: ['Lyubo', 'Любо'],
    last: ['Manev', 'Манев'],
    chapter: 0,
  },
  {
    n: '990111',
    type: 'senior',
    birth: '2002-06-06',
    first: ['Miro', 'Миро'],
    last: ['Nikolov', 'Николов'],
    chapter: 0,
  },
  {
    n: '990120',
    type: 'active',
    birth: '2008-12-12',
    first: ['Nayden', 'Найден'],
    last: ['Ozhekov', 'Ожеков'],
    chapter: 1,
  },
  {
    n: '990130',
    type: 'active',
    birth: '2008-09-09',
    first: ['Orlin', 'Орлин'],
    last: ['Pavlov', 'Павлов'],
    chapter: 0,
    demId: null,
  },
];

const PLANS: Array<[string, 'quarterly' | 'yearly']> = [
  ['990103', 'quarterly'],
  ['990109', 'quarterly'],
  ['990104', 'yearly'],
];

const LEGACY: Array<[string, number | null, LegacyKind, number, LegacyCurrency]> = [
  ['990107', null, 'opening', 3000, 'BGN'],
  ['990107', 2025, 'charge', 6000, 'BGN'],
  ['990107', 2025, 'payment', 2000, 'BGN'],
  ['990107', 2026, 'charge', 4800, 'EUR'],
  ['990110', null, 'opening', 1500, 'BGN'],
  ['990110', 2024, 'charge', 6000, 'BGN'],
  ['990110', 2024, 'payment', 6000, 'BGN'],
  ['990111', 2026, 'charge', 4800, 'EUR'],
  ['990111', 2026, 'payment', 4800, 'EUR'],
  ['990101', 2025, 'charge', 3000, 'BGN'],
  ['990101', 2025, 'payment', 1000, 'BGN'],
];

const PAYMENTS: Array<
  [string, 'current' | 'legacy', 'bank_transfer' | 'cash', number, string, string, string | null]
> = [
  ['990101', 'current', 'bank_transfer', 800, '2027-01-04', 'DM-990101-2027-01', null],
  ['990109', 'current', 'cash', 5000, '2027-01-06', 'DM-990109-2027-01', 'overpayment: credit'],
  ['990120', 'current', 'bank_transfer', 800, '2027-01-07', 'DM-990120-2027-01', null],
  ['990102', 'current', 'bank_transfer', 400, '2027-01-08', 'DM-990102-2027-01', 'half of January'],
  ['990107', 'legacy', 'bank_transfer', 1500, '2027-01-07', 'DM-990107-OLD', null],
];

/** The id of a golden person (the DeM ID decides). */
export function goldenId(demId: string): ID {
  return P(demId);
}

/** Adds the fictional people, plans, the first run (5 January 2027), the old ledger and the payments to the stored ledger. */
export function applyGoldenDues(chapterIds: [ID, ID]): DuesState {
  const state = loadState();
  for (const p of PEOPLE) {
    state.people.push({
      id: P(p.n),
      demId: p.demId === undefined ? p.n : p.demId,
      chapterId: chapterIds[p.chapter],
      nameEn: `${p.first[0]} ${p.last[0]}`,
      nameBg: `${p.first[1]} ${p.last[1]}`,
      memberType: p.type,
      status: 'active',
      birthDate: p.birth,
      claimedUserId: null,
    });
  }
  for (const [n, cadence] of PLANS) {
    state.plans.push({
      id: `dgold-plan-${n}`,
      subjectId: P(n),
      cadence,
      effectiveFrom: '2027-01-01',
      chosenBy: null,
    });
  }
  state.settings.remindersFrom = '2027-02-01';
  runDailyFor(state, '2027-01-05', false);
  LEGACY.forEach(([n, year, kind, minor, currency], i) => {
    state.legacy.push({
      id: `dgold-leg-${i}`,
      subjectId: P(n),
      year,
      kind,
      amountCents: legacyCents(minor, currency),
      originalMinor: minor,
      originalCurrency: currency,
      note: null,
    });
  });
  for (const [n, ledger, method, amountCents, receivedOn, reference, note] of PAYMENTS) {
    const s = resolveSubject(state, P(n));
    if (!s) continue;
    applyPayment(state, s, {
      ledger,
      method,
      amountCents,
      receivedOn,
      reference,
      note,
      recordedBy: null,
      action: 'dues.payment_recorded',
      actor: null,
    });
  }
  storeState(state);
  return state;
}
