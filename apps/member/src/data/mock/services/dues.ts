import { can } from '@/auth/policy';
import { ForbiddenError, NotFoundError } from '@/data/errors';
import {
  appendAudit,
  db,
  type DuesChargeRow,
  type DuesPersonRow,
  type DuesState,
} from '@/data/store';
import type { ID, ISODate, Subject } from '@/domain';
import {
  addDays,
  allocate,
  bankReference,
  lastChargeableMonth,
  monthStart,
  monthsBetween,
  nextCharges,
  rateFor,
  reminderStages,
  isOverdue,
  typeOwes,
} from '@/domain/rules/dues';
import type {
  AccountState,
  Cents,
  DuesAdjustment,
  DuesBalances,
  DuesCharge,
  DuesPayment,
  DuesPlan,
  DuesSubjectRef,
  LegacyEntry,
  MemberDuesRow,
} from '@/domain/types/dues';
import { toSofiaDateKey } from '@/i18n/format';
import { clock } from '@/lib/clock';
import { clone, createId } from '@/lib/ids';

import { notifyUsers } from './notify';

/**
 * The dues engine of the mock (M2f.2): pure functions over one `DuesState` record, mirroring the SQL band of M2f.1 rule for
 * rule (`internal.dues_process_subject`, `dues_charge_status`, the balances, the access checks). The repository loads the
 * state, calls these, and stores what changed. Nothing here reads the clock except `today()`.
 */

const NATIONAL = { chapterId: null, level: 'national' } as const;
const LEDGER_ID = 'ledger';

/** Today in Europe/Sofia, `YYYY-MM-DD` (the same day the SQL RPCs use). */
export function today(): ISODate {
  return toSofiaDateKey(clock.now());
}

export function loadState(): DuesState {
  const row = db.get('duesLedger', LEDGER_ID);
  if (!row) throw new NotFoundError('dues', LEDGER_ID);
  return clone(row.state);
}

export function storeState(state: DuesState): void {
  db.upsert('duesLedger', { id: LEDGER_ID, state });
}

// ---------------------------------------------------------------------------------------------
// Subjects
// ---------------------------------------------------------------------------------------------

export interface LedgerSubject {
  id: ID;
  kind: 'person' | 'user';
  demId: string | null;
  chapterId: ID;
  nameEn: string;
  nameBg: string;
  memberType: DuesPersonRow['memberType'];
  status: DuesPersonRow['status'];
  birthDate: ISODate | null;
  /** The account that pays (the person's own, or the self-signup account). */
  accountId: ID | null;
  /** First month owed (self-signup members only). */
  activeFrom: ISODate | null;
}

function statusOfUser(userId: ID): DuesPersonRow['status'] {
  return db.get('users', userId)?.status ?? 'pending';
}

function personSubject(person: DuesPersonRow): LedgerSubject {
  const member = person.claimedUserId ? db.get('members', person.claimedUserId) : undefined;
  return {
    id: person.id,
    kind: 'person',
    demId: person.demId ?? member?.demId ?? null,
    chapterId: member?.chapterId ?? person.chapterId,
    nameEn: person.nameEn,
    nameBg: person.nameBg,
    memberType: member?.memberType ?? person.memberType,
    status: member ? statusOfUser(member.userId) : person.status,
    birthDate: person.birthDate ?? member?.private.birthDate ?? null,
    accountId: member ? member.userId : null,
    activeFrom: null,
  };
}

function userSubject(userId: ID): LedgerSubject | null {
  const member = db.get('members', userId);
  if (!member) return null;
  return {
    id: userId,
    kind: 'user',
    demId: member.demId,
    chapterId: member.chapterId,
    nameEn: `${member.firstName.en} ${member.lastName.en}`,
    nameBg: `${member.firstName.bg} ${member.lastName.bg}`,
    memberType: member.memberType === 'parent' ? 'parent' : member.memberType,
    status: statusOfUser(userId),
    birthDate: member.private.birthDate ?? null,
    accountId: userId,
    activeFrom: monthStart(member.joinedAt),
  };
}

function claimedUsers(state: DuesState): Set<ID> {
  return new Set(state.people.flatMap((p) => (p.claimedUserId ? [p.claimedUserId] : [])));
}

/** Every ledger subject: the registry people, and the active or senior accounts that have no registry person. */
export function allSubjects(state: DuesState): LedgerSubject[] {
  const claimed = claimedUsers(state);
  const users = db
    .list('members')
    .filter(
      (m) => (m.memberType === 'active' || m.memberType === 'senior') && !claimed.has(m.userId),
    )
    .sort((a, b) => (a.userId < b.userId ? -1 : 1))
    .flatMap((m) => {
      const s = userSubject(m.userId);
      return s ? [s] : [];
    });
  return [...state.people.map(personSubject), ...users];
}

/** Any id the app knows: a person, the account of a claimed person, or a self-signup account. */
export function resolveSubject(state: DuesState, id: ID): LedgerSubject | null {
  const person =
    state.people.find((p) => p.id === id) ?? state.people.find((p) => p.claimedUserId === id);
  if (person) return personSubject(person);
  const member = db.get('members', id);
  if (!member || !['active', 'senior', 'advisor'].includes(member.memberType)) return null;
  return userSubject(id);
}

// ---------------------------------------------------------------------------------------------
// Access (the same checks as `internal.dues_can_*`)
// ---------------------------------------------------------------------------------------------

export function canPay(subject: Subject, s: LedgerSubject): boolean {
  return (
    !!s.accountId && can(subject, 'payment.pay', { ownerId: s.accountId, chapterId: s.chapterId })
  );
}
export function canRead(subject: Subject, chapterId: ID): boolean {
  return (
    can(subject, 'payment.read.all', NATIONAL) ||
    can(subject, 'payment.read.chapter', { chapterId })
  );
}
export function canRecord(subject: Subject, chapterId: ID): boolean {
  return can(subject, 'payment.record', { chapterId });
}
export function canRecordNational(subject: Subject): boolean {
  return can(subject, 'payment.record', NATIONAL);
}
export function readsAll(subject: Subject): boolean {
  return can(subject, 'payment.read.all', NATIONAL);
}
export function canManage(subject: Subject): boolean {
  return can(subject, 'system.manage', NATIONAL);
}

/** The chapters a reader may look at: null means all. A caller who reads nothing is refused. */
export function requireReader(subject: Subject): ID[] | null {
  if (readsAll(subject)) return null;
  const ids = db
    .list('chapters')
    .filter((c) => canRead(subject, c.id))
    .map((c) => c.id);
  if (ids.length === 0) throw new ForbiddenError('permission_denied');
  return ids;
}

// ---------------------------------------------------------------------------------------------
// Ledger arithmetic
// ---------------------------------------------------------------------------------------------

export interface ChargeView {
  row: DuesChargeRow;
  paidCents: Cents;
  outstandingCents: Cents;
  overdue: boolean;
}

/** `internal.dues_charge_status`: the open charges of one subject with their allocation and overdue flag. */
export function chargeViews(state: DuesState, subjectId: ID, asOf: ISODate): ChargeView[] {
  const open = state.charges.filter((c) => c.subjectId === subjectId && c.state === 'open');
  const { allocations } = allocate(
    open.map((c) => ({
      id: c.id,
      dueDate: c.dueDate,
      periodStart: c.periodStart,
      amountCents: c.amountCents,
    })),
    state.payments
      .filter((p) => p.subjectId === subjectId && p.ledger === 'current' && p.state === 'valid')
      .map((p) => p.amountCents),
    state.adjustments
      .filter((a) => a.subjectId === subjectId && a.ledger === 'current')
      .map((a) => a.deltaCents),
  );
  return open
    .map((row) => {
      const a = allocations.find((x) => x.id === row.id);
      const paidCents = a?.paidCents ?? 0;
      const outstandingCents = row.amountCents - paidCents;
      return {
        row,
        paidCents,
        outstandingCents,
        overdue: isOverdue(row, outstandingCents, state.settings.remindersFrom, asOf),
      };
    })
    .sort((a, b) =>
      a.row.dueDate === b.row.dueDate
        ? cmp(a.row.periodStart, b.row.periodStart)
        : cmp(a.row.dueDate, b.row.dueDate),
    );
}

function cmp(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

export function hasLegacy(state: DuesState, subjectId: ID): boolean {
  return state.legacy.some((e) => e.subjectId === subjectId);
}

/** The balance of one ledger: charged - paid + adjusted; positive means owed. */
export function ledgerTotals(
  state: DuesState,
  subjectId: ID,
  ledger: 'current' | 'legacy',
): { charged: Cents; paid: Cents; adjusted: Cents; balance: Cents } {
  const adjusted = state.adjustments
    .filter((a) => a.subjectId === subjectId && a.ledger === ledger)
    .reduce((n, a) => n + a.deltaCents, 0);
  const validPaid = state.payments
    .filter((p) => p.subjectId === subjectId && p.ledger === ledger && p.state === 'valid')
    .reduce((n, p) => n + p.amountCents, 0);
  let charged: number;
  let paid: number;
  if (ledger === 'current') {
    charged = state.charges
      .filter((c) => c.subjectId === subjectId && c.state === 'open')
      .reduce((n, c) => n + c.amountCents, 0);
    paid = validPaid;
  } else {
    const rows = state.legacy.filter((e) => e.subjectId === subjectId);
    charged = rows.filter((e) => e.kind !== 'payment').reduce((n, e) => n + e.amountCents, 0);
    paid =
      rows.filter((e) => e.kind === 'payment').reduce((n, e) => n + e.amountCents, 0) + validPaid;
  }
  return { charged, paid, adjusted, balance: charged - paid + adjusted };
}

export function balancesOf(state: DuesState, subjectId: ID, asOf: ISODate): DuesBalances {
  const cur = ledgerTotals(state, subjectId, 'current');
  const views = chargeViews(state, subjectId, asOf);
  const overdue = views.filter((v) => v.overdue);
  return {
    current: {
      paidCents: cur.paid,
      arrearsCents: overdue.reduce((n, v) => n + v.outstandingCents, 0),
      balanceCents: cur.balance,
      chargedCents: cur.charged,
      adjustedCents: cur.adjusted,
      overdueCharges: overdue.length,
    },
    legacy: hasLegacy(state, subjectId)
      ? (() => {
          const l = ledgerTotals(state, subjectId, 'legacy');
          return {
            paidCents: l.paid,
            balanceCents: l.balance,
            chargedCents: l.charged,
            adjustedCents: l.adjusted,
          };
        })()
      : null,
  };
}

/** R3: does the person owe dues now (stored type, active, not past the month of the 21st birthday). */
export function owesDues(s: LedgerSubject, asOf: ISODate): boolean {
  const last = lastChargeableMonth(s.birthDate);
  return (
    typeOwes(s.memberType, s.birthDate) &&
    s.status === 'active' &&
    (last === null || last >= monthStart(asOf))
  );
}

export function planOf(state: DuesState, subjectId: ID): DuesPlan | null {
  const plans = state.plans
    .filter((p) => p.subjectId === subjectId)
    .sort((a, b) => cmp(b.effectiveFrom, a.effectiveFrom));
  const latest = plans[0];
  return latest ? { cadence: latest.cadence, effectiveFrom: latest.effectiveFrom } : null;
}

/** The first month with no charge yet (at least the start month, and this month for the figures that look ahead). */
export function firstUnchargedMonth(state: DuesState, subjectId: ID, asOf: ISODate): ISODate {
  const ends = state.charges
    .filter((c) => c.subjectId === subjectId && c.state === 'open')
    .map((c) => c.periodEnd);
  if (ends.length === 0)
    return state.settings.startMonth > monthStart(asOf)
      ? state.settings.startMonth
      : monthStart(asOf);
  return addDays(ends.sort().at(-1) as string, 1);
}

export function creditOverLimit(state: DuesState, s: LedgerSubject, asOf: ISODate): Cents {
  const credit = -ledgerTotals(state, s.id, 'current').balance;
  const last = lastChargeableMonth(s.birthDate);
  if (credit <= 0 || last === null) return 0;
  const from = firstUnchargedMonth(state, s.id, asOf);
  const months = Math.max(0, monthsBetween(from, last) + 1);
  const rate = rateFor(state.rates, asOf);
  return Math.max(0, credit - months * (rate?.monthlyCents ?? 0));
}

/** How many months may still be paid ahead (at most 12, never past the 21st-birthday month). */
export function aheadMax(state: DuesState, s: LedgerSubject, asOf: ISODate): number {
  if (!owesDues(s, asOf)) return 0;
  const last = lastChargeableMonth(s.birthDate);
  if (last === null) return 12;
  const from = firstUnchargedMonth(state, s.id, asOf);
  return Math.min(12, Math.max(0, monthsBetween(from, last) + 1));
}

// ---------------------------------------------------------------------------------------------
// Views (the shapes of the contracts)
// ---------------------------------------------------------------------------------------------

export function subjectRef(s: LedgerSubject): DuesSubjectRef {
  return {
    id: s.id,
    demId: s.demId,
    chapterId: s.chapterId,
    displayName: { en: s.nameEn, bg: s.nameBg },
  };
}

export function chargeJson(v: ChargeView, demId: string | null): DuesCharge {
  const { row } = v;
  return {
    id: row.id,
    periodStart: row.periodStart,
    periodEnd: row.periodEnd,
    dueDate: row.dueDate,
    cadence: row.cadence,
    monthsCharged: row.monthsCharged,
    amountCents: row.amountCents,
    paidCents: v.paidCents,
    outstandingCents: v.outstandingCents,
    status:
      v.outstandingCents <= 0
        ? 'paid'
        : v.overdue
          ? 'overdue'
          : v.paidCents > 0
            ? 'partial'
            : 'unpaid',
    reference: demId ? bankReference(demId, row.periodStart) : null,
  };
}

/** The newest 24 charges, void ones included (status void). */
export function chargesJson(
  state: DuesState,
  s: LedgerSubject,
  asOf: ISODate,
  limit = 24,
): DuesCharge[] {
  const views = new Map(chargeViews(state, s.id, asOf).map((v) => [v.row.id, v]));
  return state.charges
    .filter((c) => c.subjectId === s.id)
    .sort((a, b) => cmp(b.periodStart, a.periodStart))
    .slice(0, limit)
    .map((row) => {
      const v = views.get(row.id);
      if (!v) {
        return {
          ...chargeJson({ row, paidCents: 0, outstandingCents: 0, overdue: false }, s.demId),
          status: 'void' as const,
        };
      }
      return chargeJson(v, s.demId);
    });
}

export function paymentJson(state: DuesState, id: ID): DuesPayment {
  const p = state.payments.find((x) => x.id === id);
  if (!p) throw new NotFoundError('payment', id);
  const r = state.receipts.find((x) => x.paymentId === id);
  return {
    id: p.id,
    ledger: p.ledger,
    method: p.method,
    amountCents: p.amountCents,
    receivedOn: p.receivedOn,
    reference: p.reference,
    state: p.state,
    note: p.note,
    receiptNumber: r?.number ?? null,
    receiptState: r?.state ?? null,
  };
}

export function paymentsJson(state: DuesState, subjectId: ID, limit = 24): DuesPayment[] {
  return state.payments
    .filter((p) => p.subjectId === subjectId)
    .sort((a, b) =>
      a.receivedOn === b.receivedOn
        ? cmp(b.createdAt, a.createdAt)
        : cmp(b.receivedOn, a.receivedOn),
    )
    .slice(0, limit)
    .map((p) => paymentJson(state, p.id));
}

export function adjustmentJson(a: DuesState['adjustments'][number]): DuesAdjustment {
  return {
    id: a.id,
    ledger: a.ledger,
    kind: a.kind,
    deltaCents: a.deltaCents,
    reasonCode: a.reasonCode,
    note: a.note,
    createdAt: a.createdAt,
  };
}

export function legacyJson(state: DuesState, subjectId: ID): LegacyEntry[] {
  return state.legacy
    .filter((e) => e.subjectId === subjectId)
    .sort((a, b) => {
      const ao = a.kind === 'opening' ? 0 : 1;
      const bo = b.kind === 'opening' ? 0 : 1;
      return ao - bo || (a.year ?? 0) - (b.year ?? 0) || cmp(a.kind, b.kind) || cmp(a.id, b.id);
    })
    .map((e) => ({
      id: e.id,
      year: e.year,
      kind: e.kind,
      amountCents: e.amountCents,
      originalMinor: e.originalMinor,
      originalCurrency: e.originalCurrency,
      note: e.note,
    }));
}

export function accountState(s: LedgerSubject): AccountState {
  return s.accountId ? 'account' : 'none';
}

/** One row of the member table (`internal.dues_table`). */
export function memberRow(
  state: DuesState,
  s: LedgerSubject,
  asOf: ISODate,
): MemberDuesRow & { owes: boolean; hasLedger: boolean } {
  const views = chargeViews(state, s.id, asOf);
  const arrears = views.filter((v) => v.overdue).reduce((n, v) => n + v.outstandingCents, 0);
  const chapter = db.get('chapters', s.chapterId);
  const lastPayment = state.payments
    .filter((p) => p.subjectId === s.id && p.state === 'valid')
    .map((p) => p.receivedOn)
    .sort()
    .at(-1);
  const legacy = hasLegacy(state, s.id);
  return {
    id: s.id,
    demId: s.demId,
    cadence: planOf(state, s.id)?.cadence ?? 'monthly',
    owesDues: owesDues(s, asOf),
    owes: owesDues(s, asOf),
    chapterId: s.chapterId,
    chapterName: chapter?.name ?? { en: '', bg: '' },
    displayName: { en: s.nameEn, bg: s.nameBg },
    accountState: accountState(s),
    arrearsCents: arrears,
    balanceCents: ledgerTotals(state, s.id, 'current').balance,
    demIdMissing: s.demId === null,
    lastPaymentOn: lastPayment ?? null,
    birthDateMissing: s.birthDate === null,
    legacyBalanceCents: legacy ? ledgerTotals(state, s.id, 'legacy').balance : null,
    hasLedger:
      state.charges.some((c) => c.subjectId === s.id) ||
      state.payments.some((p) => p.subjectId === s.id),
  };
}

// ---------------------------------------------------------------------------------------------
// Payments
// ---------------------------------------------------------------------------------------------

/** The payers of a subject (the account and its linked parents) get the message. */
export function payerSet(accountId: ID | null): ID[] {
  if (!accountId) return [];
  const parents = db
    .list('members')
    .filter((m) => m.memberType === 'parent' && m.linkedMemberIds.includes(accountId))
    .map((m) => m.userId);
  return [accountId, ...parents.sort()];
}

/** The payments allocation of `internal.dues_payment_periods`: the periods a new payment covers. */
function periodsCovered(
  state: DuesState,
  subjectId: ID,
  poolBefore: Cents,
  amount: Cents,
): { from: ISODate | null; to: ISODate | null } {
  const open = state.charges
    .filter((c) => c.subjectId === subjectId && c.state === 'open')
    .sort((a, b) =>
      a.dueDate === b.dueDate
        ? a.periodStart < b.periodStart
          ? -1
          : 1
        : a.dueDate < b.dueDate
          ? -1
          : 1,
    );
  let before = 0;
  let from: ISODate | null = null;
  let to: ISODate | null = null;
  for (const c of open) {
    const upper = Math.min(before + c.amountCents, poolBefore + amount);
    if (c.amountCents > 0 && upper > Math.max(before, poolBefore)) {
      if (from === null || c.periodStart < from) from = c.periodStart;
      if (to === null || c.periodEnd > to) to = c.periodEnd;
    }
    before += c.amountCents;
  }
  return { from, to };
}

function poolOf(state: DuesState, subjectId: ID): Cents {
  const paid = state.payments
    .filter((p) => p.subjectId === subjectId && p.ledger === 'current' && p.state === 'valid')
    .reduce((n, p) => n + p.amountCents, 0);
  const adjusted = state.adjustments
    .filter((a) => a.subjectId === subjectId && a.ledger === 'current')
    .reduce((n, a) => n + a.deltaCents, 0);
  return paid - adjusted;
}

/** `internal.dues_apply_payment`: the payment, its numbered receipt, the audit rows and the message. */
export function applyPayment(
  state: DuesState,
  s: LedgerSubject,
  input: {
    ledger: 'current' | 'legacy';
    method: 'bank_transfer' | 'cash' | 'stripe';
    amountCents: Cents;
    receivedOn: ISODate;
    reference: string | null;
    note: string | null;
    recordedBy: ID | null;
    action: 'dues.payment_recorded' | 'dues.provider_event_applied';
    actor: Subject | null;
  },
): ID {
  const periods =
    input.ledger === 'current'
      ? periodsCovered(state, s.id, poolOf(state, s.id), input.amountCents)
      : { from: null, to: null };
  const id = createId('dpay');
  const at = clock.nowIso();
  state.payments.push({
    id,
    subjectId: s.id,
    ledger: input.ledger,
    method: input.method,
    amountCents: input.amountCents,
    receivedOn: input.receivedOn,
    reference: input.reference,
    note: input.note,
    state: 'valid',
    voidReason: null,
    recordedBy: input.recordedBy,
    createdAt: at,
  });
  const year = today().slice(0, 4);
  const next = (state.receiptCounters[year] ?? 0) + 1;
  state.receiptCounters[year] = next;
  const number = `DM-R-${year}-${String(next).padStart(6, '0')}`;
  const receiptId = createId('drec');
  state.receipts.push({
    id: receiptId,
    paymentId: id,
    number,
    issuedAt: at,
    purpose: input.ledger === 'legacy' ? 'old_debts' : 'dues',
    periodFrom: periods.from,
    periodTo: periods.to,
    state: 'valid',
    cancelledAt: null,
  });
  appendAudit(input.actor, {
    action: input.action,
    entityType: 'payment',
    entityId: id,
    chapterId: s.chapterId,
    summary: {
      kind: 'key',
      key:
        input.action === 'dues.payment_recorded'
          ? 'dues.audit.paymentRecorded'
          : 'dues.audit.providerEventApplied',
    },
    metadata: {
      paymentId: id,
      amountCents: input.amountCents,
      ledger: input.ledger,
      method: input.method,
    },
  });
  appendAudit(input.actor, {
    action: 'dues.receipt_issued',
    entityType: 'dues_receipt',
    entityId: receiptId,
    chapterId: s.chapterId,
    summary: { kind: 'key', key: 'dues.audit.receiptIssued' },
    metadata: { receiptId, paymentId: id },
  });
  notifyUsers(payerSet(s.accountId), {
    category: 'account',
    title: { kind: 'key', key: 'dues.notifications.paymentRecorded.title' },
    body: {
      kind: 'key',
      key: 'dues.notifications.paymentRecorded.body',
      params: { amountCents: input.amountCents, receiptNumber: number, ledger: input.ledger },
    },
    link: { to: `/dues/receipt/${id}`, entityType: 'payment', entityId: id },
    actorId: input.actor?.userId ?? null,
  });
  return id;
}

// ---------------------------------------------------------------------------------------------
// The daily run (`internal.dues_run_daily`)
// ---------------------------------------------------------------------------------------------

export interface RunResult {
  runDate: ISODate;
  created: number;
  voided: number;
  reminders: number;
  skippedNoAccount: number;
  skippedNoDemId: number;
}

/** Voids what R3 forbids, creates what is due, sends the reminders. Idempotent for one date. Pure on `state`; messages go out when `remind`. */
export function runDaily(
  state: DuesState,
  asOf: ISODate,
  remind: boolean,
  newId: (prefix: string) => ID,
): RunResult {
  const result: RunResult = {
    runDate: asOf,
    created: 0,
    voided: 0,
    reminders: 0,
    skippedNoAccount: 0,
    skippedNoDemId: 0,
  };
  const { settings, rates } = state;
  for (const s of allSubjects(state)) {
    const last = lastChargeableMonth(s.birthDate);
    const owes = typeOwes(s.memberType, s.birthDate);
    for (const c of state.charges
      .filter((x) => x.subjectId === s.id && x.state === 'open')
      .sort((a, b) => cmp(a.periodStart, b.periodStart))) {
      const allowed = last ? monthsBetween(c.periodStart, last) + 1 : 12;
      if (allowed < c.monthsCharged) {
        c.state = 'void';
        c.voidReason = 'age_out';
        result.voided += 1;
      } else if ((!owes || s.status === 'expelled') && c.dueDate > asOf) {
        c.state = 'void';
        c.voidReason = 'not_active';
        result.voided += 1;
      }
    }
    if (!owes || s.status !== 'active') continue;
    if (!s.demId) {
      if (last === null || last >= settings.startMonth) result.skippedNoDemId += 1;
      continue;
    }
    const planned = nextCharges(
      {
        person: {
          demId: s.demId,
          birthDate: s.birthDate,
          memberType: s.memberType,
          status: s.status,
          activeFrom: s.activeFrom,
        },
        plans: state.plans.filter((p) => p.subjectId === s.id),
        rates,
        charged: state.charges.filter((c) => c.subjectId === s.id && c.state === 'open'),
        startMonth: settings.startMonth,
        generateAheadDays: settings.generateAheadDays,
      },
      asOf,
    );
    for (const p of planned) {
      state.charges.push({
        id: newId('dchg'),
        subjectId: s.id,
        cadence: p.cadence,
        periodStart: p.periodStart,
        periodEnd: p.periodEnd,
        dueDate: p.dueDate,
        monthsCharged: p.monthsCharged,
        amountCents: p.amountCents,
        state: 'open',
        voidReason: null,
      });
      result.created += 1;
    }
  }
  if (remind && settings.remindersFrom && asOf >= settings.remindersFrom) {
    for (const s of allSubjects(state)) {
      for (const v of chargeViews(state, s.id, asOf).filter((x) => x.outstandingCents > 0)) {
        const sent = settings.reminderOffsets.flatMap((_, i) =>
          state.reminders.includes(`${v.row.id}:${i + 1}`) ? [i + 1] : [],
        );
        const { due, top } = reminderStages(
          v.row,
          settings.reminderOffsets,
          settings.remindersFrom,
          sent,
          asOf,
        );
        if (due.length === 0 || top === null) continue;
        for (const stage of due) state.reminders.push(`${v.row.id}:${stage}`);
        const recipients = payerSet(s.accountId);
        if (recipients.length === 0) {
          result.skippedNoAccount += 1;
          continue;
        }
        result.reminders += notifyUsers(recipients, {
          category: 'account',
          title: { kind: 'key', key: 'dues.notifications.reminder.title' },
          body: {
            kind: 'key',
            key: 'dues.notifications.reminder.body',
            params: {
              stage: top,
              amountCents: v.outstandingCents,
              periodStart: v.row.periodStart,
              dueDate: v.row.dueDate,
            },
          },
          link: { to: '/dues', entityType: 'dues_charge', entityId: v.row.id },
          actorId: null,
        }).createdCount;
      }
    }
  }
  if (!state.runs.includes(asOf)) state.runs.push(asOf);
  return result;
}

/** The monthly notice to the sysadmins while the two confirmations are open (day 1 of the month, reminders on). */
export function pendingConfirmationNotice(state: DuesState, asOf: ISODate): number {
  const { confirmQ18Retention, confirmQ21Receipt } = state.settings;
  if (asOf.slice(8) !== '01' || (confirmQ18Retention && confirmQ21Receipt)) return 0;
  const sysadmins = db
    .list('roleAssignments')
    .filter((a) => a.role === 'sysadmin' && a.endedAt === null)
    .map((a) => a.userId);
  return notifyUsers(sysadmins, {
    category: 'account',
    title: { kind: 'key', key: 'dues.notifications.pendingConfirmation.title' },
    body: { kind: 'key', key: 'dues.notifications.pendingConfirmation.body' },
    link: null,
    actorId: null,
  }).createdCount;
}

/** The amount of a period at the monthly rate of a date, for checkout totals. */
export function monthlyRateAt(state: DuesState, on: ISODate): Cents {
  return rateFor(state.rates, on)?.monthlyCents ?? 0;
}
