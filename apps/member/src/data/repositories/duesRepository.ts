import type { ID } from '@/domain';
import type {
  AdjustInput,
  Cadence,
  CheckoutPrepared,
  DuesAdjustment,
  DuesExport,
  DuesExportKind,
  DuesMembersQuery,
  DuesOverview,
  DuesOverviewQuery,
  DuesPayment,
  DuesPlan,
  DuesRates,
  DuesSettings,
  Ledger,
  MembersPage,
  MyDues,
  PaymentsJournal,
  PaymentsJournalQuery,
  PersonLedger,
  RatesInput,
  Receipt,
  RecordPaymentInput,
  SettingsInput,
} from '@/domain/types/dues';

/**
 * Dues, payments, receipts and old debts (M2f). Each method names the database function it maps to (M2f.1). Amounts are
 * whole cents. A person id is a registry person, the account of a claimed person, or a self-signup account; the answers
 * carry the subject id. Every write needs the permission in scope before anything is read or written; a person outside the
 * caller's scope is "not found", never "forbidden" (existence masking).
 */
export interface DuesRepository {
  /** `dues_my_overview`. The own ledger, or the ledger of a linked child for a parent. */
  myOverview(person?: ID): Promise<MyDues>;
  /** `dues_set_plan`. Applies from the first month not yet charged. */
  setPlan(person: ID | undefined, cadence: Cadence): Promise<DuesPlan>;
  /** `dues_overview` (payment.read.all, or payment.read.chapter in the own chapter). */
  overview(query?: DuesOverviewQuery): Promise<DuesOverview>;
  /** `dues_members`. At most `DUES_PAGE_MAX` rows per page. */
  members(query?: DuesMembersQuery): Promise<MembersPage>;
  /** `dues_payments_list`: the payments journal of the reader's scope, newest first; at most `DUES_PAGE_MAX` rows. */
  listPayments(query?: PaymentsJournalQuery): Promise<PaymentsJournal>;
  /** `dues_person_ledger`. */
  personLedger(person: ID): Promise<PersonLedger>;
  /** `dues_record_payment` (payment.record in scope). Also issues the numbered receipt. */
  recordPayment(input: RecordPaymentInput): Promise<DuesPayment>;
  /** `dues_void_payment` (payment.record at national level only). Cancels the receipt, keeps its number. */
  voidPayment(paymentId: ID, reason: string): Promise<DuesPayment>;
  /** `dues_adjust` (payment.record at national level only). */
  adjust(input: AdjustInput): Promise<DuesAdjustment>;
  /** `dues_set_rates` (system.manage). A new row; an existing month is a conflict. */
  setRates(input: RatesInput): Promise<DuesRates>;
  /** `dues_set_settings` (system.manage). */
  setSettings(input: SettingsInput): Promise<DuesSettings>;
  /** `dues_export` (a reader in scope). One audit entry per export; at most 5000 rows. */
  exportRows(kind: DuesExportKind, filter?: DuesOverviewQuery): Promise<DuesExport>;
  /** `dues_checkout_prepare`. The amount is computed on the server. */
  checkoutPrepare(
    person: ID | undefined,
    ledger: Ledger,
    aheadMonths: number,
  ): Promise<CheckoutPrepared>;
  /** `dues_receipt_get`. */
  receipt(paymentId: ID): Promise<Receipt>;
  /** The `payment-checkout` function (M2f.5): the hosted page address for a prepared session. */
  startCheckout(sessionId: ID): Promise<{ url: string }>;
}
