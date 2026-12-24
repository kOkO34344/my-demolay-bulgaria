import { z } from 'zod';

/**
 * Dues contracts (M2f.1). Strict zod schemas for what the dues functions return; the Supabase repository adapter of
 * M2f.7 maps these shapes to the domain types of M2f.2 (same key sets). Amounts are whole cents (integers); dates are
 * `YYYY-MM-DD`; the two ledgers (`current`, `legacy`) are never summed.
 */

const id = z.string().regex(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/);
const localized = z.strictObject({ en: z.string(), bg: z.string() });
const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const cents = z.number().int();
const ledger = z.enum(['current', 'legacy']);
const cadence = z.enum(['monthly', 'quarterly', 'yearly']);
const method = z.enum(['bank_transfer', 'cash', 'stripe']);

const subjectRef = z.strictObject({
  id,
  demId: z.string().nullable(),
  chapterId: id,
  displayName: localized,
});

const currentBalance = z.strictObject({
  paidCents: cents,
  arrearsCents: cents,
  balanceCents: cents,
  chargedCents: cents,
  adjustedCents: cents,
  overdueCharges: z.number().int(),
});
const legacyBalance = z.strictObject({
  paidCents: cents,
  balanceCents: cents,
  chargedCents: cents,
  adjustedCents: cents,
});
const balances = z.strictObject({ current: currentBalance, legacy: legacyBalance.nullable() });

const chargeItem = z.strictObject({
  id,
  status: z.enum(['unpaid', 'partial', 'paid', 'overdue', 'void']),
  cadence,
  dueDate: date,
  paidCents: cents,
  periodEnd: date,
  reference: z.string().nullable(),
  amountCents: cents,
  periodStart: date,
  monthsCharged: z.number().int(),
  outstandingCents: cents,
});
const paymentItem = z.strictObject({
  id,
  note: z.string().nullable(),
  state: z.enum(['valid', 'void']),
  ledger,
  method,
  reference: z.string().nullable(),
  receivedOn: date,
  amountCents: cents,
  receiptState: z.enum(['valid', 'cancelled']).nullable(),
  receiptNumber: z.string().nullable(),
});
const adjustmentItem = z.strictObject({
  id,
  ledger,
  kind: z.string(),
  deltaCents: cents,
  reasonCode: z.string(),
  note: z.string().nullable(),
  createdAt: z.string(),
});
const legacyEntryItem = z.strictObject({
  id,
  year: z.number().int().nullable(),
  kind: z.enum(['opening', 'charge', 'payment']),
  amountCents: cents,
  originalMinor: cents,
  originalCurrency: z.enum(['EUR', 'BGN']),
  note: z.string().nullable(),
});
const planRef = z.strictObject({ cadence, effectiveFrom: date }).nullable();

export const duesPaymentSchema = paymentItem;

export const duesMyOverviewSchema = z.strictObject({
  plan: planRef,
  rates: z.strictObject({
    yearlyCents: cents,
    monthlyCents: cents,
    effectiveFrom: date,
    quarterlyCents: cents,
  }),
  charges: z.array(chargeItem),
  payerIs: z.enum(['self', 'parent']),
  subject: subjectRef.extend({ chapterId: id }),
  balances,
  owesDues: z.boolean(),
  payments: z.array(paymentItem),
  settings: z.strictObject({ startMonth: date, remindersFrom: date.nullable() }),
  nextCharge: z
    .strictObject({
      id,
      periodStart: date,
      dueDate: date,
      amountCents: cents,
      outstandingCents: cents,
      reference: z.string().nullable(),
    })
    .nullable(),
  adjustments: z.array(adjustmentItem),
  demIdMissing: z.boolean(),
  oldReference: z.string().nullable(),
  legacyEntries: z.array(legacyEntryItem),
  aheadMaxMonths: z.number().int(),
  paymentProvider: z.enum(['ready', 'disabled']),
  creditOverLimitCents: cents,
});

const ratesRow = z.strictObject({
  effectiveFrom: date,
  monthlyCents: cents,
  quarterlyCents: cents,
  yearlyCents: cents,
});

export const duesOverviewSchema = z.strictObject({
  settings: z.strictObject({
    startMonth: date,
    generateAheadDays: z.number().int(),
    reminderOffsets: z.array(z.number().int()),
    remindersFrom: date.nullable(),
    confirmQ18Retention: z.boolean(),
    confirmQ21Receipt: z.boolean(),
  }),
  rates: z.array(ratesRow),
  to: date,
  asOf: date,
  from: date,
  counts: z.strictObject({
    paidUp: z.number().int(),
    noDemId: z.number().int(),
    inArrears: z.number().int(),
    noAccount: z.number().int(),
    birthDateMissing: z.number().int(),
  }),
  legacy: z.strictObject({
    people: z.number().int(),
    paidCents: cents,
    balanceCents: cents,
    chargedCents: cents,
  }),
  byChapter: z.array(
    z.strictObject({
      name: localized,
      paidUp: z.number().int(),
      noDemId: z.number().int(),
      chapterId: id,
      inArrears: z.number().int(),
      noAccount: z.number().int(),
      arrearsCents: cents,
      chargedCents: cents,
      collectedCents: cents,
      toCollectCents: cents,
      birthDateMissing: z.number().int(),
    }),
  ),
  startMonth: date,
  arrearsCents: cents,
  chargedCents: cents,
  remindersFrom: date.nullable(),
  collectedCents: cents,
  toCollectCents: cents,
});

export const duesMembersSchema = z.strictObject({
  items: z.array(
    z.strictObject({
      id,
      demId: z.string().nullable(),
      cadence,
      owesDues: z.boolean(),
      chapterId: id,
      chapterName: localized,
      displayName: localized,
      accountState: z.enum(['account', 'none']),
      arrearsCents: cents,
      balanceCents: cents,
      demIdMissing: z.boolean(),
      lastPaymentOn: date.nullable(),
      birthDateMissing: z.boolean(),
      legacyBalanceCents: cents.nullable(),
    }),
  ),
  total: z.number().int(),
});

export const duesPersonLedgerSchema = z.strictObject({
  plan: planRef,
  charges: z.array(chargeItem),
  subject: subjectRef,
  balances,
  owesDues: z.boolean(),
  payments: z.array(paymentItem),
  canAdjust: z.boolean(),
  canRecord: z.boolean(),
  adjustments: z.array(adjustmentItem),
  accountState: z.enum(['account', 'none']),
  demIdMissing: z.boolean(),
  oldReference: z.string().nullable(),
  legacyEntries: z.array(legacyEntryItem),
  birthDateMissing: z.boolean(),
  creditOverLimitCents: cents,
});

export const duesReceiptSchema = z.strictObject({
  paymentId: id,
  number: z.string(),
  state: z.enum(['valid', 'cancelled']),
  issuedAt: z.string(),
  cancelledAt: z.string().nullable(),
  amountCents: cents,
  currency: z.literal('EUR'),
  method,
  ledger,
  purpose: z.string().nullable(),
  periodFrom: date.nullable(),
  periodTo: date.nullable(),
  reference: z.string().nullable(),
  receivedOn: date,
  payer: z.strictObject({ displayName: localized, demId: z.string().nullable() }),
  chapterName: localized,
});

export const duesCheckoutSchema = z.strictObject({
  sessionId: id,
  amountCents: cents,
  currency: z.literal('EUR'),
  reference: z.string(),
  aheadMonths: z.number().int(),
});

/** `dues_set_plan`: the plan as stored, applying from the first month not yet charged. */
export const duesPlanSchema = z.strictObject({ cadence, effectiveFrom: date });

/** `dues_adjust`: the adjustment as stored. */
export const duesAdjustmentSchema = adjustmentItem;

/** `dues_set_rates`: the new rate row. */
export const duesRatesSchema = ratesRow;

/** `dues_set_settings`: every setting after the change. */
export const duesSettingsSchema = z.strictObject({
  startMonth: date,
  generateAheadDays: z.number().int(),
  reminderOffsets: z.array(z.number().int()),
  remindersFrom: date.nullable(),
  confirmQ18Retention: z.boolean(),
  confirmQ21Receipt: z.boolean(),
});

/** `dues_export`: rows for the CSV the browser builds (scalars only). */
export const duesExportSchema = z.strictObject({
  kind: z.enum(['balances', 'payments']),
  rows: z.array(z.record(z.string(), z.union([z.string(), z.number(), z.null()]))),
});

/**
 * `dues_payments_list` (M2f.7): the payments journal of the reader's scope, newest first. `validCents` sums the valid
 * payments of the filter per ledger (the two ledgers are never added together). No note, no void reason.
 */
export const duesPaymentsListSchema = z.strictObject({
  items: z.array(
    z.strictObject({
      id,
      personId: id,
      displayName: localized,
      demId: z.string().nullable(),
      chapterId: id,
      chapterName: localized,
      ledger,
      method,
      amountCents: cents,
      receivedOn: date,
      reference: z.string().nullable(),
      state: z.enum(['valid', 'void']),
      receiptNumber: z.string().nullable(),
      receiptState: z.enum(['valid', 'cancelled']).nullable(),
      recordedAt: z.string(),
    }),
  ),
  total: z.number().int(),
  validCents: z.strictObject({ current: cents, legacy: cents }),
});

/**
 * `dues_checkout_session` (M2f.5): the caller's own prepared card payment, read by the payment-checkout function before it
 * asks the provider for the hosted page. `personId` is the person record or, for a member without one, the account.
 */
export const duesCheckoutSessionSchema = z.strictObject({
  sessionId: id,
  personId: id,
  ledger,
  amountCents: cents,
  currency: z.literal('EUR'),
  reference: z.string(),
  expiresAt: z.string(),
  providerSessionId: z.string().nullable(),
});
