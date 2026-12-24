import type { ISODate } from '../types/common';
import type { Cadence, Cents, DuesPlan, DuesRates } from '../types/dues';

/**
 * Dues rules (M2f), pure and integer only. They mirror `supabase/migrations/2026010195*` (the mock repository and the
 * golden test hold the two together). Dates are `YYYY-MM-DD` strings computed in UTC, so no time zone enters. A function
 * that depends on the day takes it as `asOf`; nothing here reads the clock.
 *
 * R3 who owes and until when · R4 proration (round half up) · R5 plans and bridge months · R6 oldest-first allocation ·
 * R7 overdue · R8 reminder stages · R9 bank references · R12 receipt numbers.
 */

const MS_DAY = 86_400_000;

function parse(date: ISODate): { y: number; m: number; d: number } {
  const [y, m, d] = date.split('-').map(Number);
  return { y: y ?? 1970, m: m ?? 1, d: d ?? 1 };
}

function iso(y: number, m: number, d: number): ISODate {
  return `${String(y).padStart(4, '0')}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
}

/** The first day of the month of a date. */
export function monthStart(date: ISODate): ISODate {
  const { y, m } = parse(date);
  return iso(y, m, 1);
}

/** `date` moved by `n` whole months, on the first of the month (use with month starts). */
export function addMonths(date: ISODate, n: number): ISODate {
  const { y, m } = parse(date);
  const index = y * 12 + (m - 1) + n;
  return iso(Math.floor(index / 12), (index % 12) + 1, 1);
}

/** `date` moved by `n` days. */
export function addDays(date: ISODate, n: number): ISODate {
  const { y, m, d } = parse(date);
  return new Date(Date.UTC(y, m - 1, d) + n * MS_DAY).toISOString().slice(0, 10);
}

/** Whole months from the month of `a` to the month of `b` (b later is positive). */
export function monthsBetween(a: ISODate, b: ISODate): number {
  const x = parse(a);
  const y = parse(b);
  return (y.y - x.y) * 12 + (y.m - x.m);
}

export const MONTHS_OF: Record<Cadence, number> = { monthly: 1, quarterly: 3, yearly: 12 };

/** The calendar period that holds `month` for a cadence: the month, its quarter (Jan, Apr, Jul, Oct) or its year. */
export function periodFor(
  cadence: Cadence,
  month: ISODate,
): { periodStart: ISODate; periodEnd: ISODate; months: number } {
  const { y, m } = parse(month);
  const months = MONTHS_OF[cadence];
  const startMonth =
    cadence === 'yearly' ? 1 : cadence === 'quarterly' ? Math.floor((m - 1) / 3) * 3 + 1 : m;
  const periodStart = iso(y, startMonth, 1);
  return { periodStart, periodEnd: addDays(addMonths(periodStart, months), -1), months };
}

/** True for a leap year. */
function isLeap(y: number): boolean {
  return (y % 4 === 0 && y % 100 !== 0) || y % 400 === 0;
}

/**
 * R3: the last month that is owed, as the first day of the month of the 21st birthday (the month of the birthday itself is
 * still owed). Someone born on 29 February turns 21 on 1 March of a common year. Null for an unknown birth date.
 */
export function lastChargeableMonth(birthDate: ISODate | null): ISODate | null {
  if (!birthDate) return null;
  const { y, m, d } = parse(birthDate);
  const year = y + 21;
  if (m === 2 && d === 29 && !isLeap(year)) return iso(year, 3, 1);
  return iso(year, m, 1);
}

/**
 * R3 and R4: how many months of a period still count. `periodStart` is the first month of the period, `periodMonths` its
 * length. Months before `activeFrom` (a member who joined later) and after the month of the 21st birthday do not count.
 */
export function chargeableMonths(
  birthDate: ISODate | null,
  activeFrom: ISODate | null,
  periodStart: ISODate,
  periodMonths: number,
): number {
  const last = lastChargeableMonth(birthDate);
  let count = 0;
  for (let i = 0; i < periodMonths; i += 1) {
    const month = addMonths(periodStart, i);
    if (activeFrom && month < monthStart(activeFrom)) continue;
    if (last && month > last) continue;
    count += 1;
  }
  return count;
}

/** The rate row in force on a date: the latest that started on or before it. */
export function rateFor(rates: readonly DuesRates[], on: ISODate): DuesRates | null {
  let found: DuesRates | null = null;
  for (const rate of rates) {
    if (rate.effectiveFrom <= on && (!found || rate.effectiveFrom > found.effectiveFrom))
      found = rate;
  }
  return found;
}

/** The price of a whole period at a rate. */
export function periodCents(rate: DuesRates, cadence: Cadence): Cents {
  return cadence === 'yearly'
    ? rate.yearlyCents
    : cadence === 'quarterly'
      ? rate.quarterlyCents
      : rate.monthlyCents;
}

/** R4: `round_half_up(period price * chargeable months / period months)`, integers only. */
export function chargeAmount(rate: DuesRates, cadence: Cadence, months: number): Cents {
  const periodMonths = MONTHS_OF[cadence];
  const whole = Math.trunc(months);
  return Math.floor((2 * periodCents(rate, cadence) * whole + periodMonths) / (2 * periodMonths));
}

export interface DuesPerson {
  demId: string | null;
  birthDate: ISODate | null;
  /** The stored member type: only `active`, or `senior` with a known birth date, owes. */
  memberType: 'active' | 'senior' | 'advisor' | 'parent';
  /** `active` is the only status that is charged. */
  status: 'pending' | 'active' | 'suspended' | 'expelled';
  /** First month owed for a self-signup member (the month of joining); null for a registry person. */
  activeFrom?: ISODate | null;
}

/** R3 rule 1. */
export function typeOwes(memberType: DuesPerson['memberType'], birthDate: ISODate | null): boolean {
  return memberType === 'active' || (memberType === 'senior' && birthDate !== null);
}

export interface PlannedCharge {
  cadence: Cadence;
  periodStart: ISODate;
  periodEnd: ISODate;
  dueDate: ISODate;
  monthsCharged: number;
  amountCents: Cents;
  /** The `effectiveFrom` of the rate row used. */
  rateFrom: ISODate;
}

export interface NextChargesInput {
  person: DuesPerson;
  plans: readonly DuesPlan[];
  rates: readonly DuesRates[];
  /** The open (not void) periods already charged. */
  charged: ReadonlyArray<{ periodStart: ISODate; periodEnd: ISODate }>;
  startMonth: ISODate;
  generateAheadDays: number;
}

/**
 * R2 to R5: the charges to create on `asOf`. Charging starts at the first month that is not charged yet (never before the
 * start month) and runs to `asOf + generateAheadDays`. A quarterly or yearly plan is charged month by month until the
 * boundary of its period (bridge months). A person without a DeM ID, a type that does not owe, or a status other than
 * `active` gets nothing. Pure: the caller stores the result.
 */
export function nextCharges(input: NextChargesInput, asOf: ISODate): PlannedCharge[] {
  const { person, plans, rates, charged } = input;
  if (!typeOwes(person.memberType, person.birthDate) || person.status !== 'active' || !person.demId)
    return [];
  const last = lastChargeableMonth(person.birthDate);
  const horizon = addDays(asOf, input.generateAheadDays);
  const first =
    input.person.activeFrom && input.person.activeFrom > input.startMonth
      ? monthStart(input.person.activeFrom)
      : input.startMonth;
  let cursor = first;
  for (const c of charged) {
    const next = addDays(c.periodEnd, 1);
    if (next > cursor && c.periodEnd >= first) cursor = next;
  }
  const out: PlannedCharge[] = [];
  while (cursor <= horizon && (last === null || cursor <= last)) {
    const plan = [...plans]
      .filter((p) => p.effectiveFrom <= cursor)
      .sort((a, b) => (a.effectiveFrom < b.effectiveFrom ? 1 : -1))[0];
    const { m } = parse(cursor);
    let cadence: Cadence = plan?.cadence ?? 'monthly';
    if (cadence === 'quarterly' && [1, 4, 7, 10].includes(m)) cadence = 'quarterly';
    else if (cadence === 'yearly' && m === 1) cadence = 'yearly';
    else cadence = 'monthly';
    const months = MONTHS_OF[cadence];
    const rate = rateFor(rates, cursor);
    if (!rate) break;
    const chargeable = last === null ? months : Math.min(months, monthsBetween(cursor, last) + 1);
    out.push({
      cadence,
      periodStart: cursor,
      periodEnd: addDays(addMonths(cursor, months), -1),
      dueDate: cursor,
      monthsCharged: chargeable,
      amountCents: chargeAmount(rate, cadence, chargeable),
      rateFrom: rate.effectiveFrom,
    });
    cursor = addMonths(cursor, months);
  }
  return out;
}

export interface AllocatableCharge {
  id: string;
  dueDate: ISODate;
  periodStart: ISODate;
  amountCents: Cents;
}

export interface Allocation {
  id: string;
  paidCents: Cents;
  outstandingCents: Cents;
}

/**
 * R6: payments minus adjustments of the current ledger form one pool that pays the open charges oldest first. What is left
 * over is credit. `payments` are the valid amounts, `adjustments` the deltas (below zero lowers what is owed).
 */
export function allocate(
  charges: readonly AllocatableCharge[],
  payments: readonly Cents[],
  adjustments: readonly Cents[],
): { allocations: Allocation[]; creditCents: Cents } {
  let pool = payments.reduce((a, b) => a + b, 0) - adjustments.reduce((a, b) => a + b, 0);
  const ordered = [...charges].sort((a, b) =>
    a.dueDate === b.dueDate
      ? a.periodStart < b.periodStart
        ? -1
        : 1
      : a.dueDate < b.dueDate
        ? -1
        : 1,
  );
  const allocations = ordered.map((c) => {
    const paid = Math.min(c.amountCents, Math.max(0, pool));
    pool -= c.amountCents;
    return { id: c.id, paidCents: paid, outstandingCents: c.amountCents - paid };
  });
  const owed = ordered.reduce((sum, c) => sum + c.amountCents, 0);
  const totalPool = payments.reduce((a, b) => a + b, 0) - adjustments.reduce((a, b) => a + b, 0);
  return { allocations, creditCents: Math.max(0, totalPool - owed) };
}

/**
 * R7: overdue from the later of the due date and `remindersFrom`, plus one day, while something is outstanding. With no
 * `remindersFrom` nothing is overdue (the sysadmin sets it at launch).
 */
export function isOverdue(
  charge: { dueDate: ISODate },
  remainingCents: Cents,
  remindersFrom: ISODate | null,
  asOf: ISODate,
): boolean {
  if (remainingCents <= 0 || !remindersFrom) return false;
  const from = charge.dueDate > remindersFrom ? charge.dueDate : remindersFrom;
  return asOf >= addDays(from, 1);
}

/**
 * R8: the reminder stages (1-based positions in `offsets`, days from the due date) that are due on `asOf` and not yet sent,
 * and the one to send now: the latest, so a person who missed a few days gets one message, not several.
 */
export function reminderStages(
  charge: { dueDate: ISODate },
  offsets: readonly number[],
  remindersFrom: ISODate | null,
  alreadySent: readonly number[],
  asOf: ISODate,
): { due: number[]; top: number | null } {
  if (!remindersFrom || asOf < remindersFrom) return { due: [], top: null };
  const due: number[] = [];
  offsets.forEach((offset, index) => {
    const stage = index + 1;
    const at = addDays(charge.dueDate, offset);
    const effective = at > remindersFrom ? at : remindersFrom;
    if (effective <= asOf && !alreadySent.includes(stage)) due.push(stage);
  });
  return { due, top: due.length > 0 ? Math.max(...due) : null };
}

/** R9: `DM-<DeM ID>-<YYYY-MM>` of the first month of a period; the old debts use `DM-<DeM ID>-OLD`. */
export function bankReference(demId: string, month: ISODate | null): string {
  return month === null ? `DM-${demId}-OLD` : `DM-${demId}-${month.slice(0, 7)}`;
}

export interface ParsedReference {
  demId: string;
  /** `YYYY-MM-01`, or null for the old debts. */
  month: ISODate | null;
  old: boolean;
}

/** Reads a reference as the payer typed it: case and spacing tolerant; null when it is not one. */
export function parseBankReference(text: string): ParsedReference | null {
  const cleaned = text
    .replace(/[\s\u00a0]+/g, '')
    .replace(/[‐‑‒–—−]/g, '-')
    .toUpperCase();
  const match = /^DM-?(\d{4,10})-(?:(\d{4})-?(0[1-9]|1[0-2])|(OLD))$/.exec(cleaned);
  if (!match) return null;
  if (match[4]) return { demId: match[1] as string, month: null, old: true };
  return { demId: match[1] as string, month: `${match[2]}-${match[3]}-01`, old: false };
}

/** The IBAN in groups of four, for reading and copying. */
export function ibanGroups(iban: string): string {
  return iban
    .replace(/\s+/g, '')
    .replace(/(.{4})/g, '$1 ')
    .trim();
}

/** ISO 13616: the letters are numbers (A is 10), the number modulo 97 must be 1. */
export function isValidIban(iban: string): boolean {
  const clean = iban.replace(/\s+/g, '').toUpperCase();
  if (!/^[A-Z]{2}\d{2}[A-Z0-9]{11,30}$/.test(clean)) return false;
  const moved = clean.slice(4) + clean.slice(0, 4);
  let remainder = 0;
  for (const ch of moved) {
    const value = ch >= 'A' ? String(ch.charCodeAt(0) - 55) : ch;
    for (const digit of value) remainder = (remainder * 10 + Number(digit)) % 97;
  }
  return remainder === 1;
}

/** R12: `DM-R-<year>-<six digits>`. */
export const receiptNumberPattern = /^DM-R-\d{4}-\d{6}$/;

/** The fixed conversion rate of the Bulgarian lev to the euro (BGN per EUR). */
export const BGN_PER_EUR = 1.95583;

/**
 * An old-ledger amount in euro cents: euro stays; leva (stotinki) are divided by 1.95583 and rounded half up, in integers
 * (the rate as 195583 / 100000), so no float enters.
 */
export function legacyCents(minor: number, currency: 'EUR' | 'BGN'): Cents {
  return currency === 'EUR' ? minor : Math.floor((2 * minor * 100000 + 195583) / (2 * 195583));
}
