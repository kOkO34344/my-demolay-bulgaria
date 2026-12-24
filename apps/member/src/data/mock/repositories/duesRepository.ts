import { ConflictError, ForbiddenError, NotFoundError, ValidationError } from '@/data/errors';
import type { DuesRepository } from '@/data/repositories';
import { appendAudit, db, mockCall, requireSubject, type DuesState } from '@/data/store';
import type { ID, ISODate, Subject } from '@/domain';
import { DB_LIMITS } from '@/domain/limits';
import { addDays, bankReference, rateFor, typeOwes } from '@/domain/rules/dues';
import {
  adjustSchema,
  duesMembersQuerySchema,
  paymentsJournalQuerySchema,
  planSchema,
  ratesSchema,
  recordPaymentSchema,
  settingsSchema,
  voidReasonSchema,
} from '@/domain/schemas/dues';
import type {
  AdjustInput,
  CheckoutPrepared,
  DuesChapterRow,
  DuesExportRow,
  DuesOverview,
  MemberDuesRow,
  MyDues,
  PaymentJournalRow,
  PaymentsJournal,
  PersonLedger,
  Receipt,
  RecordPaymentInput,
  SettingsInput,
} from '@/domain/types/dues';
import { createId } from '@/lib/ids';
import { clock } from '@/lib/clock';

import {
  accountState,
  applyPayment,
  adjustmentJson,
  aheadMax,
  allSubjects,
  balancesOf,
  canManage,
  canPay,
  canRead,
  canRecord,
  canRecordNational,
  chargeViews,
  chargesJson,
  creditOverLimit,
  firstUnchargedMonth,
  hasLegacy,
  ledgerTotals,
  legacyJson,
  loadState,
  memberRow,
  owesDues,
  paymentJson,
  paymentsJson,
  planOf,
  requireReader,
  resolveSubject,
  storeState,
  subjectRef,
  today,
  type LedgerSubject,
} from '../services/dues';
import { runDailyAndStore } from '../services/duesRun';

/**
 * Dues — emulated `dues_my_overview`, `dues_set_plan`, `dues_overview`, `dues_members`, `dues_person_ledger`,
 * `dues_record_payment`, `dues_void_payment`, `dues_adjust`, `dues_set_rates`, `dues_set_settings`, `dues_export`,
 * `dues_checkout_prepare`, `dues_receipt_get` and (the card provider's webhook, applied at once) `startCheckout`.
 * Every check runs before any read of a ledger or any write, in the order of the SQL band of M2f.1, and answers with its
 * error keys: a person outside the caller's scope is "not found", not "forbidden". Money is whole cents.
 */

const PROVIDER_READY = (): boolean => import.meta.env.VITE_PAYMENTS_STRIPE === 'on';

function notFound(id: string): NotFoundError {
  return new NotFoundError('dues_subject', id);
}

function invalid(field: string, code: string): ValidationError {
  return new ValidationError({ [field]: code }, 'dbCore.errors.invalidInput');
}

function isDate(value: unknown): value is ISODate {
  return (
    typeof value === 'string' &&
    /^\d{4}-\d{2}-\d{2}$/.test(value) &&
    !Number.isNaN(Date.parse(value))
  );
}

function myOverviewOf(subject: Subject, state: DuesState, s: LedgerSubject): MyDues {
  const asOf = today();
  const settings = state.settings;
  const rate =
    rateFor(state.rates, asOf > settings.startMonth ? asOf : settings.startMonth) ?? state.rates[0];
  if (!rate) throw new NotFoundError('dues_rates', 'none');
  const next = chargeViews(state, s.id, asOf).find((v) => v.outstandingCents > 0);
  const legacy = hasLegacy(state, s.id);
  return {
    subject: subjectRef(s),
    owesDues: owesDues(s, asOf),
    payerIs: s.accountId === subject.userId ? 'self' : 'parent',
    demIdMissing: s.demId === null,
    settings: { startMonth: settings.startMonth, remindersFrom: settings.remindersFrom },
    rates: rate,
    plan: planOf(state, s.id),
    paymentProvider: PROVIDER_READY() ? 'ready' : 'disabled',
    balances: balancesOf(state, s.id, asOf),
    nextCharge: next
      ? {
          id: next.row.id,
          periodStart: next.row.periodStart,
          dueDate: next.row.dueDate,
          amountCents: next.row.amountCents,
          outstandingCents: next.outstandingCents,
          reference: s.demId ? bankReference(s.demId, next.row.periodStart) : null,
        }
      : null,
    oldReference: legacy && s.demId ? bankReference(s.demId, null) : null,
    charges: chargesJson(state, s, asOf, 24),
    payments: paymentsJson(state, s.id, 24),
    legacyEntries: legacy ? legacyJson(state, s.id) : [],
    adjustments: state.adjustments
      .filter((a) => a.subjectId === s.id)
      .sort((a, b) => (a.createdAt < b.createdAt ? 1 : -1))
      .map(adjustmentJson),
    aheadMaxMonths: aheadMax(state, s, asOf),
    creditOverLimitCents: creditOverLimit(state, s, asOf),
  };
}

export function createMockDuesRepository(): DuesRepository {
  /** The scope of a reader and the subjects in it. */
  function readerScope(subject: Subject): ID[] | null {
    return requireReader(subject);
  }
  function inScope(scope: ID[] | null, chapterId: ID): boolean {
    return scope === null || scope.includes(chapterId);
  }

  return {
    myOverview: (person) =>
      mockCall((): MyDues => {
        const subject = requireSubject();
        const state = runDailyAndStore();
        const target = person ?? subject.userId;
        const s = resolveSubject(state, target);
        if (!s || !canPay(subject, s)) throw notFound(target);
        return myOverviewOf(subject, state, s);
      }),

    setPlan: (person, cadence) =>
      mockCall(() => {
        const subject = requireSubject();
        const parsed = planSchema.safeParse({ person, cadence });
        if (!parsed.success) throw invalid('cadence', 'invalid');
        const state = runDailyAndStore();
        const target = person ?? subject.userId;
        const s = resolveSubject(state, target);
        if (!s || !canPay(subject, s)) throw notFound(target);
        if (!typeOwes(s.memberType, s.birthDate)) throw new ConflictError('dues.errors.notOwed');
        const ends = state.charges
          .filter((c) => c.subjectId === s.id && c.state === 'open')
          .map((c) => c.periodEnd);
        const base =
          ends.length > 0
            ? addDays([...ends].sort().at(-1) as string, 1)
            : state.settings.startMonth;
        const effectiveFrom = base > state.settings.startMonth ? base : state.settings.startMonth;
        const id = createId('dplan');
        state.plans.push({ id, subjectId: s.id, cadence, effectiveFrom, chosenBy: subject.userId });
        appendAudit(subject, {
          action: 'dues.plan_set',
          entityType: 'dues_plan',
          entityId: id,
          chapterId: s.chapterId,
          summary: { kind: 'key', key: 'dues.audit.planSet' },
          metadata: { planId: id, cadence, effectiveFrom },
        });
        storeState(state);
        return { cadence, effectiveFrom };
      }),

    overview: (query = {}) =>
      mockCall((): DuesOverview => {
        const subject = requireSubject();
        const scope = readerScope(subject);
        const asOf = today();
        const state = runDailyAndStore();
        const from = query.from ?? `${asOf.slice(0, 4)}-01-01`;
        const to = query.to ?? asOf;
        if (query.chapterId && !inScope(scope, query.chapterId)) throw notFound(query.chapterId);
        if (to < from) throw invalid('to', 'beforeFrom');
        const rows = allSubjects(state)
          .filter(
            (s) =>
              inScope(scope, s.chapterId) && (!query.chapterId || s.chapterId === query.chapterId),
          )
          .map((s) => ({ s, row: memberRow(state, s, asOf) }));
        const keys = new Set(rows.map((r) => r.s.id));
        const charges = rows.flatMap(({ s }) =>
          chargeViews(state, s.id, asOf)
            .filter((v) => v.row.dueDate >= from && v.row.dueDate <= to)
            .map((v) => ({ chapterId: s.chapterId, ...v })),
        );
        const payments = state.payments.filter(
          (p) =>
            keys.has(p.subjectId) &&
            p.ledger === 'current' &&
            p.state === 'valid' &&
            p.receivedOn >= from &&
            p.receivedOn <= to,
        );
        const chapterOf = new Map(rows.map((r) => [r.s.id, r.s.chapterId]));
        const sum = (xs: number[]) => xs.reduce((a, b) => a + b, 0);
        const byChapter: DuesChapterRow[] = [...new Set(rows.map((r) => r.s.chapterId))]
          .flatMap((chapterId) => {
            const chapter = db.get('chapters', chapterId);
            if (!chapter || chapter.kind !== 'chapter') return [];
            const mine = rows.filter((r) => r.s.chapterId === chapterId);
            const own = charges.filter((c) => c.chapterId === chapterId);
            return [
              {
                chapterId,
                name: chapter.name,
                chargedCents: sum(own.map((c) => c.row.amountCents)),
                collectedCents: sum(
                  payments
                    .filter((p) => chapterOf.get(p.subjectId) === chapterId)
                    .map((p) => p.amountCents),
                ),
                toCollectCents: sum(own.map((c) => c.outstandingCents)),
                arrearsCents: sum(own.filter((c) => c.overdue).map((c) => c.outstandingCents)),
                paidUp: mine.filter(
                  (r) => r.row.owes && r.row.arrearsCents === 0 && r.row.balanceCents <= 0,
                ).length,
                inArrears: mine.filter((r) => r.row.owes && r.row.arrearsCents > 0).length,
                noAccount: mine.filter((r) => r.row.owes && r.s.accountId === null).length,
                birthDateMissing: mine.filter((r) => r.row.owes && r.s.birthDate === null).length,
                noDemId: mine.filter((r) => r.row.owes && r.s.demId === null).length,
              },
            ];
          })
          .sort((a, b) => (a.name.en < b.name.en ? -1 : 1));
        const total = (k: keyof DuesChapterRow) => sum(byChapter.map((c) => c[k] as number));
        const legacyRows = rows.filter((r) => hasLegacy(state, r.s.id));
        const legacyTotals = legacyRows.map((r) => ledgerTotals(state, r.s.id, 'legacy'));
        return {
          from,
          to,
          asOf,
          startMonth: state.settings.startMonth,
          remindersFrom: state.settings.remindersFrom,
          chargedCents: sum(charges.map((c) => c.row.amountCents)),
          collectedCents: sum(payments.map((p) => p.amountCents)),
          toCollectCents: sum(charges.map((c) => c.outstandingCents)),
          arrearsCents: sum(charges.filter((c) => c.overdue).map((c) => c.outstandingCents)),
          counts: {
            paidUp: total('paidUp'),
            inArrears: total('inArrears'),
            noAccount: total('noAccount'),
            birthDateMissing: total('birthDateMissing'),
            noDemId: total('noDemId'),
          },
          byChapter,
          legacy: {
            people: legacyRows.length,
            chargedCents: sum(legacyTotals.map((t) => t.charged)),
            paidCents: sum(legacyTotals.map((t) => t.paid)),
            balanceCents: sum(legacyTotals.map((t) => t.balance)),
          },
          settings: state.settings,
          rates: [...state.rates].sort((a, b) => (a.effectiveFrom < b.effectiveFrom ? -1 : 1)),
        };
      }),

    members: (query = {}) =>
      mockCall(() => {
        const subject = requireSubject();
        const scope = readerScope(subject);
        const parsed = duesMembersQuerySchema.safeParse(query);
        if (!parsed.success) throw invalid('filter', 'invalid');
        const state = runDailyAndStore();
        const asOf = today();
        const limit = Math.min(Math.max(query.limit ?? 50, 1), DB_LIMITS.DUES_PAGE_MAX);
        const offset = Math.max(query.offset ?? 0, 0);
        if (query.chapterId && !inScope(scope, query.chapterId)) throw notFound(query.chapterId);
        const q = (query.q ?? '').trim().toLowerCase();
        const rows = allSubjects(state)
          .filter(
            (s) =>
              inScope(scope, s.chapterId) && (!query.chapterId || s.chapterId === query.chapterId),
          )
          .map((s) => ({ s, row: memberRow(state, s, asOf) }))
          .filter(({ s, row }) => row.owes || row.hasLedger || hasLegacy(state, s.id))
          .filter(
            ({ s }) =>
              q === '' ||
              (s.demId ?? '').toLowerCase() === q ||
              s.nameEn.toLowerCase().includes(q) ||
              s.nameBg.toLowerCase().includes(q),
          )
          .filter(({ s, row }) => {
            switch (query.state) {
              case undefined:
                return true;
              case 'paid_up':
                return row.owes && row.arrearsCents === 0 && row.balanceCents <= 0;
              case 'arrears':
                return row.arrearsCents > 0;
              case 'credit':
                return row.balanceCents < 0;
              case 'no_account':
                return row.owes && s.accountId === null;
              case 'birth_date_missing':
                return row.owes && s.birthDate === null;
              case 'no_dem_id':
                return row.owes && s.demId === null;
              case 'owes':
                return row.owes;
              case 'legacy':
                return hasLegacy(state, s.id);
            }
          })
          .sort((a, b) => {
            const ca = db.get('chapters', a.s.chapterId)?.name.en ?? '';
            const cb = db.get('chapters', b.s.chapterId)?.name.en ?? '';
            return (
              ca.localeCompare(cb) ||
              a.s.nameEn.localeCompare(b.s.nameEn) ||
              (a.s.id < b.s.id ? -1 : 1)
            );
          });
        const items: MemberDuesRow[] = rows.slice(offset, offset + limit).map(({ row }) => {
          const { owes: _o, hasLedger: _h, ...rest } = row;
          void _o;
          void _h;
          return rest;
        });
        return { items, total: rows.length };
      }),

    listPayments: (query = {}) =>
      mockCall((): PaymentsJournal => {
        const subject = requireSubject();
        const scope = readerScope(subject);
        const parsed = paymentsJournalQuerySchema.safeParse(query);
        if (!parsed.success) {
          const beforeFrom = parsed.error.issues.some((i) => i.message === 'beforeFrom');
          throw beforeFrom ? invalid('to', 'beforeFrom') : invalid('filter', 'invalid');
        }
        if (query.chapterId && !inScope(scope, query.chapterId)) throw notFound(query.chapterId);
        const state = loadState();
        const limit = Math.min(Math.max(query.limit ?? 50, 1), DB_LIMITS.DUES_PAGE_MAX);
        const offset = Math.max(query.offset ?? 0, 0);
        const subjects = new Map(
          allSubjects(state)
            .filter(
              (s) =>
                inScope(scope, s.chapterId) &&
                (!query.chapterId || s.chapterId === query.chapterId),
            )
            .map((s) => [s.id, s]),
        );
        const rows = state.payments
          .filter(
            (p) =>
              subjects.has(p.subjectId) &&
              (!query.from || p.receivedOn >= query.from) &&
              (!query.to || p.receivedOn <= query.to) &&
              (!query.method || p.method === query.method) &&
              (!query.state || p.state === query.state) &&
              (!query.ledger || p.ledger === query.ledger),
          )
          .sort((a, b) =>
            a.receivedOn !== b.receivedOn
              ? a.receivedOn < b.receivedOn
                ? 1
                : -1
              : a.createdAt !== b.createdAt
                ? a.createdAt < b.createdAt
                  ? 1
                  : -1
                : a.id < b.id
                  ? -1
                  : 1,
          );
        const valid = (ledger: 'current' | 'legacy') =>
          rows
            .filter((p) => p.state === 'valid' && p.ledger === ledger)
            .reduce((sum, p) => sum + p.amountCents, 0);
        const items = rows.slice(offset, offset + limit).map((p): PaymentJournalRow => {
          const s = subjects.get(p.subjectId) as LedgerSubject;
          const receipt = state.receipts.find((r) => r.paymentId === p.id);
          return {
            id: p.id,
            personId: s.id,
            displayName: { en: s.nameEn, bg: s.nameBg },
            demId: s.demId,
            chapterId: s.chapterId,
            chapterName: db.get('chapters', s.chapterId)?.name ?? { en: '', bg: '' },
            ledger: p.ledger,
            method: p.method,
            amountCents: p.amountCents,
            receivedOn: p.receivedOn,
            reference: p.reference,
            state: p.state,
            receiptNumber: receipt?.number ?? null,
            receiptState: receipt?.state ?? null,
            recordedAt: p.createdAt,
          };
        });
        return {
          items,
          total: rows.length,
          validCents: { current: valid('current'), legacy: valid('legacy') },
        };
      }),

    personLedger: (person) =>
      mockCall((): PersonLedger => {
        const subject = requireSubject();
        const scope = readerScope(subject);
        const state = runDailyAndStore();
        const s = resolveSubject(state, person);
        if (!s || !inScope(scope, s.chapterId)) throw notFound(person);
        const asOf = today();
        return {
          subject: subjectRef(s),
          owesDues: typeOwes(s.memberType, s.birthDate) && s.status === 'active',
          accountState: accountState(s),
          birthDateMissing: s.birthDate === null,
          demIdMissing: s.demId === null,
          plan: planOf(state, s.id),
          balances: balancesOf(state, s.id, asOf),
          charges: chargesJson(state, s, asOf, 200),
          payments: paymentsJson(state, s.id, 200),
          adjustments: state.adjustments
            .filter((a) => a.subjectId === s.id)
            .sort((a, b) => (a.createdAt < b.createdAt ? 1 : -1))
            .map(adjustmentJson),
          legacyEntries: legacyJson(state, s.id),
          oldReference: s.demId ? bankReference(s.demId, null) : null,
          creditOverLimitCents: creditOverLimit(state, s, asOf),
          canRecord: canRecord(subject, s.chapterId),
          canAdjust: canRecordNational(subject),
        };
      }),

    recordPayment: (input: RecordPaymentInput) =>
      mockCall(() => {
        const subject = requireSubject();
        // order of the SQL: the amount, the ledger, the method, the date, the note; then the person and the permission
        if (!Number.isInteger(input.amountCents) || input.amountCents <= 0)
          throw new ValidationError(
            { amountCents: 'dues.errors.badAmount' },
            'dues.errors.badAmount',
          );
        if (input.ledger !== 'current' && input.ledger !== 'legacy')
          throw invalid('ledger', 'invalid');
        if (input.method !== 'bank_transfer' && input.method !== 'cash')
          throw new ValidationError(
            { method: 'dues.errors.methodNotAllowed' },
            'dues.errors.methodNotAllowed',
          );
        if (!isDate(input.receivedOn) || input.receivedOn > today())
          throw new ValidationError(
            { receivedOn: 'dues.errors.futureDate' },
            'dues.errors.futureDate',
          );
        if ((input.note ?? '').length > 200) throw invalid('note', 'tooLong');
        const parsed = recordPaymentSchema.safeParse(input);
        if (!parsed.success) throw invalid('payment', 'invalid');
        const state = runDailyAndStore();
        const s = resolveSubject(state, input.person);
        if (!s || !(canRead(subject, s.chapterId) || canRecord(subject, s.chapterId)))
          throw notFound(input.person);
        if (!canRecord(subject, s.chapterId)) throw new ForbiddenError('permission_denied');
        if (input.ledger === 'legacy' && s.kind !== 'person') throw invalid('ledger', 'noOldDebts');
        const reference =
          (input.reference ?? '').trim() === '' ? null : (input.reference as string).trim();
        const duplicate = state.payments.some(
          (p) =>
            p.subjectId === s.id &&
            p.state === 'valid' &&
            p.ledger === input.ledger &&
            p.amountCents === input.amountCents &&
            p.receivedOn === input.receivedOn &&
            (p.reference ?? '') === (reference ?? ''),
        );
        if (duplicate && !input.confirmDuplicate)
          throw new ConflictError('dues.errors.duplicatePayment');
        const id = applyPayment(state, s, {
          ledger: input.ledger,
          method: input.method,
          amountCents: input.amountCents,
          receivedOn: input.receivedOn,
          reference,
          note: (input.note ?? '').trim() === '' ? null : (input.note as string).trim(),
          recordedBy: subject.userId,
          action: 'dues.payment_recorded',
          actor: subject,
        });
        storeState(state);
        return paymentJson(state, id);
      }),

    voidPayment: (paymentId, reason) =>
      mockCall(() => {
        const subject = requireSubject();
        const state = runDailyAndStore();
        const p = state.payments.find((x) => x.id === paymentId);
        const s = p ? resolveSubject(state, p.subjectId) : null;
        if (!p || !s || !(canRead(subject, s.chapterId) || canRecord(subject, s.chapterId)))
          throw notFound(paymentId);
        if (!canRecordNational(subject)) throw new ForbiddenError('permission_denied');
        if (!voidReasonSchema.safeParse(reason).success)
          throw new ValidationError(
            { reason: 'dues.errors.reasonRequired' },
            'dues.errors.reasonRequired',
          );
        if (p.state === 'void') throw new ConflictError('dues.errors.alreadyVoid');
        p.state = 'void';
        p.voidReason = reason.trim();
        const receipt = state.receipts.find((r) => r.paymentId === p.id);
        if (receipt) {
          receipt.state = 'cancelled';
          receipt.cancelledAt = clock.nowIso();
        }
        appendAudit(subject, {
          action: 'dues.payment_voided',
          entityType: 'payment',
          entityId: p.id,
          chapterId: s.chapterId,
          summary: { kind: 'key', key: 'dues.audit.paymentVoided' },
          metadata: { paymentId: p.id, amountCents: p.amountCents, ledger: p.ledger },
        });
        storeState(state);
        return paymentJson(state, p.id);
      }),

    adjust: (input: AdjustInput) =>
      mockCall(() => {
        const subject = requireSubject();
        const state = runDailyAndStore();
        const s = resolveSubject(state, input.person);
        if (!s || !(canRead(subject, s.chapterId) || canRecord(subject, s.chapterId)))
          throw notFound(input.person);
        if (!canRecordNational(subject)) throw new ForbiddenError('permission_denied');
        const parsed = adjustSchema.safeParse(input);
        if (!parsed.success || (input.ledger === 'legacy' && s.kind !== 'person'))
          throw invalid('adjustment', 'invalid');
        const id = createId('dadj');
        const row = {
          id,
          subjectId: s.id,
          ledger: input.ledger,
          kind: input.kind,
          deltaCents: input.deltaCents,
          reasonCode: input.reasonCode,
          note: (input.note ?? '').trim() === '' ? null : (input.note as string).trim(),
          createdBy: subject.userId,
          createdAt: clock.nowIso(),
        };
        state.adjustments.push(row);
        appendAudit(subject, {
          action: 'dues.charge_adjusted',
          entityType: 'dues_charge',
          entityId: id,
          chapterId: s.chapterId,
          summary: { kind: 'key', key: 'dues.audit.chargeAdjusted' },
          metadata: {
            adjustmentId: id,
            kind: input.kind,
            deltaCents: input.deltaCents,
            ledger: input.ledger,
            reasonCode: input.reasonCode,
          },
        });
        storeState(state);
        return adjustmentJson(row);
      }),

    setRates: (input) =>
      mockCall(() => {
        const subject = requireSubject();
        if (!canManage(subject)) throw new ForbiddenError('permission_denied');
        const parsed = ratesSchema.safeParse(input);
        if (!parsed.success) throw invalid('rates', 'invalid');
        const state = loadState();
        if (state.rates.some((r) => r.effectiveFrom === input.effectiveFrom))
          throw new ConflictError('dues.errors.rateExists');
        const rate = {
          effectiveFrom: input.effectiveFrom,
          monthlyCents: input.monthlyCents,
          quarterlyCents: input.quarterlyCents,
          yearlyCents: input.yearlyCents,
        };
        state.rates.push(rate);
        appendAudit(subject, {
          action: 'dues.rate_set',
          entityType: 'dues_setting',
          entityId: input.effectiveFrom,
          chapterId: null,
          summary: { kind: 'key', key: 'dues.audit.rateSet' },
          metadata: { ...rate },
        });
        storeState(state);
        return rate;
      }),

    setSettings: (input: SettingsInput) =>
      mockCall(() => {
        const subject = requireSubject();
        if (!canManage(subject)) throw new ForbiddenError('permission_denied');
        const keys = Object.keys(input);
        if (keys.length === 0 || !settingsSchema.safeParse(input).success)
          throw invalid('settings', 'invalid');
        const state = loadState();
        const next = { ...state.settings, ...input };
        if (
          input.startMonth &&
          input.startMonth !== state.settings.startMonth &&
          state.charges.length > 0
        ) {
          throw new ConflictError('dues.errors.startMonthLocked');
        }
        state.settings = next;
        appendAudit(subject, {
          action: 'dues.settings_set',
          entityType: 'dues_setting',
          entityId: 'true',
          chapterId: null,
          summary: { kind: 'key', key: 'dues.audit.settingsSet' },
          metadata: { fields: keys },
        });
        storeState(state);
        return next;
      }),

    exportRows: (kind, filter = {}) =>
      mockCall(() => {
        const subject = requireSubject();
        const scope = readerScope(subject);
        if (kind !== 'balances' && kind !== 'payments') throw invalid('kind', 'invalid');
        if (filter.chapterId && !inScope(scope, filter.chapterId)) throw notFound(filter.chapterId);
        const state = runDailyAndStore();
        const asOf = today();
        const subjects = allSubjects(state).filter(
          (s) =>
            inScope(scope, s.chapterId) && (!filter.chapterId || s.chapterId === filter.chapterId),
        );
        const chapterEn = (id: ID) => db.get('chapters', id)?.name.en ?? '';
        let rows: DuesExportRow[];
        if (kind === 'balances') {
          rows = subjects
            .map((s) => ({ s, row: memberRow(state, s, asOf) }))
            .filter(({ s, row }) => row.owes || row.hasLedger || hasLegacy(state, s.id))
            .sort(
              (a, b) =>
                chapterEn(a.s.chapterId).localeCompare(chapterEn(b.s.chapterId)) ||
                a.s.nameEn.localeCompare(b.s.nameEn),
            )
            .slice(0, 5000)
            .map(({ s, row }) => ({
              demId: s.demId,
              name: s.nameEn,
              chapter: chapterEn(s.chapterId),
              cadence: row.cadence,
              balanceCents: row.balanceCents,
              arrearsCents: row.arrearsCents,
              legacyBalanceCents: row.legacyBalanceCents,
              lastPaymentOn: row.lastPaymentOn,
            }));
        } else {
          const bySubject = new Map(subjects.map((s) => [s.id, s]));
          rows = state.payments
            .filter(
              (p) =>
                bySubject.has(p.subjectId) &&
                (!filter.from || p.receivedOn >= filter.from) &&
                (!filter.to || p.receivedOn <= filter.to),
            )
            .sort((a, b) =>
              a.receivedOn === b.receivedOn
                ? a.createdAt < b.createdAt
                  ? 1
                  : -1
                : a.receivedOn < b.receivedOn
                  ? 1
                  : -1,
            )
            .slice(0, 5000)
            .map((p) => {
              const s = bySubject.get(p.subjectId) as LedgerSubject;
              return {
                receivedOn: p.receivedOn,
                demId: s.demId,
                name: s.nameEn,
                chapter: chapterEn(s.chapterId),
                method: p.method,
                ledger: p.ledger,
                amountCents: p.amountCents,
                reference: p.reference,
                state: p.state,
                receiptNumber: state.receipts.find((r) => r.paymentId === p.id)?.number ?? null,
              };
            });
        }
        appendAudit(subject, {
          action: 'dues.exported',
          entityType: 'payment',
          entityId: `export:${kind}`,
          chapterId: filter.chapterId ?? null,
          summary: { kind: 'key', key: 'dues.audit.exported' },
          metadata: { kind, rows: rows.length, chapterId: filter.chapterId ?? null },
        });
        return { kind, rows };
      }),

    checkoutPrepare: (person, ledger, aheadMonths): Promise<CheckoutPrepared> =>
      mockCall(() => {
        const subject = requireSubject();
        if (ledger !== 'current' && ledger !== 'legacy') throw invalid('ledger', 'invalid');
        if (
          !Number.isInteger(aheadMonths) ||
          aheadMonths < 0 ||
          aheadMonths > 12 ||
          (ledger === 'legacy' && aheadMonths !== 0)
        ) {
          throw new ValidationError({ aheadMonths: 'range' }, 'dues.errors.aheadInvalid');
        }
        const state = runDailyAndStore();
        const asOf = today();
        const target = person ?? subject.userId;
        const s = resolveSubject(state, target);
        if (!s || !canPay(subject, s)) throw notFound(target);
        if (ledger === 'legacy' && s.kind !== 'person') throw invalid('ledger', 'noOldDebts');
        if (!s.demId) throw new ConflictError('dues.errors.noDemId');
        const outstanding = Math.max(0, ledgerTotals(state, s.id, ledger).balance);
        const ahead = ledger === 'current' ? Math.min(aheadMonths, aheadMax(state, s, asOf)) : 0;
        const rate = rateFor(
          state.rates,
          asOf > state.settings.startMonth ? asOf : state.settings.startMonth,
        );
        const total = outstanding + ahead * (rate?.monthlyCents ?? 0);
        if (total <= 0) throw new ConflictError('dues.errors.nothingToPay');
        let reference: string;
        if (ledger === 'legacy') reference = bankReference(s.demId, null);
        else {
          const first = chargeViews(state, s.id, asOf).find((v) => v.outstandingCents > 0);
          reference = bankReference(
            s.demId,
            first ? first.row.periodStart : firstUnchargedMonth(state, s.id, asOf),
          );
        }
        const id = createId('dses');
        state.sessions.push({
          id,
          subjectId: s.id,
          ledger,
          amountCents: total,
          reference,
          aheadMonths: ahead,
          state: 'pending',
          createdBy: subject.userId,
        });
        appendAudit(subject, {
          action: 'dues.checkout_started',
          entityType: 'payment',
          entityId: id,
          chapterId: s.chapterId,
          summary: { kind: 'key', key: 'dues.audit.checkoutStarted' },
          metadata: { sessionId: id, amountCents: total, ledger, aheadMonths: ahead },
        });
        storeState(state);
        return {
          sessionId: id,
          amountCents: total,
          currency: 'EUR' as const,
          reference,
          aheadMonths: ahead,
        };
      }),

    receipt: (paymentId) =>
      mockCall((): Receipt => {
        const subject = requireSubject();
        const state = loadState();
        const p = state.payments.find((x) => x.id === paymentId);
        const s = p ? resolveSubject(state, p.subjectId) : null;
        const r = p ? state.receipts.find((x) => x.paymentId === p.id) : undefined;
        if (
          !p ||
          !s ||
          !r ||
          !(canPay(subject, s) || canRead(subject, s.chapterId) || canRecord(subject, s.chapterId))
        ) {
          throw notFound(paymentId);
        }
        return {
          paymentId: p.id,
          number: r.number,
          state: r.state,
          issuedAt: r.issuedAt,
          cancelledAt: r.cancelledAt,
          amountCents: p.amountCents,
          currency: 'EUR',
          method: p.method,
          ledger: p.ledger,
          purpose: r.purpose,
          periodFrom: r.periodFrom,
          periodTo: r.periodTo,
          reference: p.reference,
          receivedOn: p.receivedOn,
          payer: { displayName: { en: s.nameEn, bg: s.nameBg }, demId: s.demId },
          chapterName: db.get('chapters', s.chapterId)?.name ?? { en: '', bg: '' },
        };
      }),

    startCheckout: (sessionId) =>
      mockCall(() => {
        const subject = requireSubject();
        if (!PROVIDER_READY()) throw new ConflictError('dues.errors.providerDisabled');
        const state = loadState();
        const session = state.sessions.find((x) => x.id === sessionId);
        const s = session ? resolveSubject(state, session.subjectId) : null;
        if (!session || !s || session.createdBy !== subject.userId) throw notFound(sessionId);
        if (session.state !== 'pending') throw new ConflictError('dues.errors.sessionState');
        // the demo has no card page: the provider's "payment completed" event is applied at once
        applyPayment(state, s, {
          ledger: session.ledger,
          method: 'stripe',
          amountCents: session.amountCents,
          receivedOn: today(),
          reference: session.reference,
          note: null,
          recordedBy: null,
          action: 'dues.provider_event_applied',
          actor: null,
        });
        session.state = 'paid';
        storeState(state);
        // the return address of the payment-checkout function (M2f.5 `returnUrls`), so the page reads one contract
        const page = session.ledger === 'legacy' ? '/dues/old' : '/dues';
        const params = new URLSearchParams({
          person: session.subjectId,
          checkout: 'success',
          session: sessionId,
        });
        return { url: `${page}?${params.toString()}` };
      }),
  };
}
