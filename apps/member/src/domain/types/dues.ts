import type { ID, ISODate, ISODateTime, LocalizedText } from './common';

/**
 * Dues (M2f). Every amount is a whole number of cents (euro); there is no float anywhere in the module. Dates are
 * `YYYY-MM-DD`. The two ledgers (`current` and `legacy`, the old debts of 2022 to 2026) are never added together.
 * The shapes mirror `supabase/contracts/dues.ts`.
 */

export type Cents = number;
export type Cadence = 'monthly' | 'quarterly' | 'yearly';
export const CADENCES: readonly Cadence[] = ['monthly', 'quarterly', 'yearly'];
export type Ledger = 'current' | 'legacy';
export type PaymentMethod = 'bank_transfer' | 'cash' | 'stripe';
/** The methods a Treasurer may record by hand (card payments arrive from the provider). */
export const RECORDABLE_METHODS: readonly PaymentMethod[] = ['bank_transfer', 'cash'];
export type ChargeStatus = 'paid' | 'partial' | 'unpaid' | 'overdue' | 'void';
export type PaymentState = 'valid' | 'void';
export type ReceiptState = 'valid' | 'cancelled';
export type PaymentProviderState = 'disabled' | 'ready';
export type AdjustmentKind = 'waiver' | 'correction' | 'write_off' | 'refund';
export const ADJUSTMENT_KINDS: readonly AdjustmentKind[] = [
  'waiver',
  'correction',
  'write_off',
  'refund',
];
export type AccountState = 'account' | 'none';
export type LegacyKind = 'opening' | 'charge' | 'payment';
export type LegacyCurrency = 'EUR' | 'BGN';

export interface DuesRates {
  effectiveFrom: ISODate;
  monthlyCents: Cents;
  quarterlyCents: Cents;
  yearlyCents: Cents;
}

export interface DuesPlan {
  cadence: Cadence;
  effectiveFrom: ISODate;
}

export interface DuesCharge {
  id: ID;
  status: ChargeStatus;
  cadence: Cadence;
  dueDate: ISODate;
  paidCents: Cents;
  periodStart: ISODate;
  periodEnd: ISODate;
  /** `DM-<DeM ID>-<YYYY-MM>` of the first month; null when the person has no DeM ID. */
  reference: string | null;
  amountCents: Cents;
  monthsCharged: number;
  outstandingCents: Cents;
}

export interface DuesPayment {
  id: ID;
  note: string | null;
  state: PaymentState;
  ledger: Ledger;
  method: PaymentMethod;
  reference: string | null;
  receivedOn: ISODate;
  amountCents: Cents;
  receiptState: ReceiptState | null;
  receiptNumber: string | null;
}

export interface DuesAdjustment {
  id: ID;
  ledger: Ledger;
  kind: AdjustmentKind;
  deltaCents: Cents;
  reasonCode: string;
  note: string | null;
  createdAt: ISODateTime;
}

export interface LegacyEntry {
  id: ID;
  year: number | null;
  kind: LegacyKind;
  amountCents: Cents;
  originalMinor: number;
  originalCurrency: LegacyCurrency;
  note: string | null;
}

export interface CurrentBalance {
  paidCents: Cents;
  arrearsCents: Cents;
  balanceCents: Cents;
  chargedCents: Cents;
  adjustedCents: Cents;
  overdueCharges: number;
}

export interface LegacyBalance {
  paidCents: Cents;
  balanceCents: Cents;
  chargedCents: Cents;
  adjustedCents: Cents;
}

/** Positive balance means owed; negative means credit. `legacy` is null for a person with no old debts. */
export interface DuesBalances {
  current: CurrentBalance;
  legacy: LegacyBalance | null;
}

export interface DuesSubjectRef {
  id: ID;
  demId: string | null;
  chapterId: ID;
  displayName: LocalizedText;
}

export interface NextCharge {
  id: ID;
  periodStart: ISODate;
  dueDate: ISODate;
  amountCents: Cents;
  outstandingCents: Cents;
  reference: string | null;
}

export interface DuesSettings {
  startMonth: ISODate;
  generateAheadDays: number;
  reminderOffsets: number[];
  remindersFrom: ISODate | null;
  confirmQ18Retention: boolean;
  confirmQ21Receipt: boolean;
}

/** What `/dues` shows a payer (the person or a linked parent). */
export interface MyDues {
  plan: DuesPlan | null;
  rates: DuesRates;
  charges: DuesCharge[];
  payerIs: 'self' | 'parent';
  subject: DuesSubjectRef;
  balances: DuesBalances;
  owesDues: boolean;
  payments: DuesPayment[];
  settings: { startMonth: ISODate; remindersFrom: ISODate | null };
  nextCharge: NextCharge | null;
  adjustments: DuesAdjustment[];
  demIdMissing: boolean;
  oldReference: string | null;
  legacyEntries: LegacyEntry[];
  aheadMaxMonths: number;
  paymentProvider: PaymentProviderState;
  creditOverLimitCents: Cents;
}

export interface DuesCounts {
  paidUp: number;
  noDemId: number;
  inArrears: number;
  noAccount: number;
  birthDateMissing: number;
}

export interface DuesChapterRow extends DuesCounts {
  name: LocalizedText;
  chapterId: ID;
  arrearsCents: Cents;
  chargedCents: Cents;
  collectedCents: Cents;
  toCollectCents: Cents;
}

/** The old debts in scope: a separate card, never added into the figures. */
export interface DuesLegacyTotals {
  people: number;
  paidCents: Cents;
  balanceCents: Cents;
  chargedCents: Cents;
}

export interface DuesOverview {
  to: ISODate;
  asOf: ISODate;
  from: ISODate;
  counts: DuesCounts;
  legacy: DuesLegacyTotals;
  byChapter: DuesChapterRow[];
  startMonth: ISODate;
  arrearsCents: Cents;
  chargedCents: Cents;
  remindersFrom: ISODate | null;
  collectedCents: Cents;
  toCollectCents: Cents;
  settings: DuesSettings;
  rates: DuesRates[];
}

export interface MemberDuesRow {
  id: ID;
  demId: string | null;
  cadence: Cadence;
  owesDues: boolean;
  chapterId: ID;
  chapterName: LocalizedText;
  displayName: LocalizedText;
  accountState: AccountState;
  arrearsCents: Cents;
  balanceCents: Cents;
  demIdMissing: boolean;
  lastPaymentOn: ISODate | null;
  birthDateMissing: boolean;
  /** The old debts, apart from the balance. Null when the person has none. */
  legacyBalanceCents: Cents | null;
}

export interface MembersPage {
  items: MemberDuesRow[];
  total: number;
}

export interface PersonLedger {
  plan: DuesPlan | null;
  charges: DuesCharge[];
  subject: DuesSubjectRef;
  balances: DuesBalances;
  owesDues: boolean;
  payments: DuesPayment[];
  canAdjust: boolean;
  canRecord: boolean;
  adjustments: DuesAdjustment[];
  accountState: AccountState;
  demIdMissing: boolean;
  oldReference: string | null;
  legacyEntries: LegacyEntry[];
  birthDateMissing: boolean;
  creditOverLimitCents: Cents;
}

export interface Receipt {
  paymentId: ID;
  number: string;
  state: ReceiptState;
  issuedAt: ISODateTime;
  cancelledAt: ISODateTime | null;
  amountCents: Cents;
  currency: 'EUR';
  method: PaymentMethod;
  ledger: Ledger;
  purpose: 'dues' | 'old_debts' | null;
  periodFrom: ISODate | null;
  periodTo: ISODate | null;
  reference: string | null;
  receivedOn: ISODate;
  payer: { displayName: LocalizedText; demId: string | null };
  chapterName: LocalizedText;
}

/** A prepared card payment: the amount was computed on the server. */
export interface CheckoutPrepared {
  sessionId: ID;
  amountCents: Cents;
  currency: 'EUR';
  reference: string;
  aheadMonths: number;
}

/**
 * The filters of the member table (`dues_members`): `owes` is everyone who owes dues now, `credit` a negative balance,
 * `legacy` everyone with an old-debts ledger (the Old debts tab).
 */
export type MemberDuesState =
  | 'paid_up'
  | 'arrears'
  | 'credit'
  | 'no_account'
  | 'birth_date_missing'
  | 'no_dem_id'
  | 'owes'
  | 'legacy';
export const MEMBER_DUES_STATES: readonly MemberDuesState[] = [
  'paid_up',
  'arrears',
  'credit',
  'no_account',
  'birth_date_missing',
  'no_dem_id',
  'owes',
  'legacy',
];

export interface DuesOverviewQuery {
  chapterId?: ID;
  from?: ISODate;
  to?: ISODate;
}

export interface DuesMembersQuery {
  chapterId?: ID;
  state?: MemberDuesState;
  /** A DeM ID or a part of a name. */
  q?: string;
  limit?: number;
  offset?: number;
}

export interface RecordPaymentInput {
  person: ID;
  ledger: Ledger;
  method: PaymentMethod;
  amountCents: Cents;
  receivedOn: ISODate;
  reference?: string | null;
  note?: string | null;
  /** True after the Treasurer saw the duplicate warning. */
  confirmDuplicate?: boolean;
}

export interface AdjustInput {
  person: ID;
  ledger: Ledger;
  kind: AdjustmentKind;
  /** Below zero lowers what is owed. */
  deltaCents: Cents;
  reasonCode: string;
  note?: string | null;
}

export type RatesInput = Omit<DuesRates, never>;
export type SettingsInput = Partial<Omit<DuesSettings, never>>;
export type DuesExportKind = 'balances' | 'payments';

/** A CSV-ready row of an export (strings and numbers only). */
export type DuesExportRow = Record<string, string | number | null>;
export interface DuesExport {
  kind: DuesExportKind;
  rows: DuesExportRow[];
}

/** One row of the payments journal (`dues_payments_list`): a payment of a person in the reader's scope. */
export interface PaymentJournalRow {
  id: ID;
  /** The ledger subject: opens the person's ledger on /treasury. */
  personId: ID;
  displayName: LocalizedText;
  demId: string | null;
  chapterId: ID;
  chapterName: LocalizedText;
  ledger: Ledger;
  method: PaymentMethod;
  amountCents: Cents;
  receivedOn: ISODate;
  reference: string | null;
  state: PaymentState;
  receiptNumber: string | null;
  receiptState: ReceiptState | null;
  recordedAt: ISODateTime;
}

/** The filters of the payments journal; `from` and `to` are dates received. */
export interface PaymentsJournalQuery {
  chapterId?: ID;
  from?: ISODate;
  to?: ISODate;
  method?: PaymentMethod;
  state?: PaymentState;
  ledger?: Ledger;
  limit?: number;
  offset?: number;
}

export interface PaymentsJournal {
  items: PaymentJournalRow[];
  total: number;
  /** The valid payments of the filter, per ledger (never added together). */
  validCents: { current: Cents; legacy: Cents };
}
