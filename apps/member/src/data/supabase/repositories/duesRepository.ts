import {
  duesAdjustmentSchema,
  duesCheckoutSchema,
  duesExportSchema,
  duesMembersSchema,
  duesMyOverviewSchema,
  duesOverviewSchema,
  duesPaymentSchema,
  duesPaymentsListSchema,
  duesPersonLedgerSchema,
  duesPlanSchema,
  duesRatesSchema,
  duesReceiptSchema,
  duesSettingsSchema,
} from '@db/contracts/dues';
import { paymentCheckoutResponseSchema } from '@db/contracts/functions';

import { NotFoundError } from '@/data/errors';
import type { DuesRepository } from '@/data/repositories';
import type { ID } from '@/domain';
import { DB_LIMITS } from '@/domain/limits';
import type {
  AdjustmentKind,
  DuesAdjustment,
  DuesMembersQuery,
  DuesOverviewQuery,
  PaymentsJournalQuery,
  Receipt,
} from '@/domain/types/dues';

import { isUuid } from '../dto';
import { invokeFunction } from '../functions';
import { callRpc, type SupabaseDeps } from '../rpc';

/**
 * The Supabase dues repository (M2f.7) on the database functions of band 95; each method names its function in the
 * interface. The writes that take `p_request_id` are audited calls (the ambient request id, read before anything is
 * awaited, and one retry on a network failure); `dues_export` audits on the server without a request id. The database
 * decides who may read or write and answers a person outside the caller's scope with `PT404`; an id that is not a uuid
 * cannot name anything, so it is "not found" here without a round trip. Page sizes are capped at `DUES_PAGE_MAX` on both
 * sides. A card payment is two steps: `dues_checkout_prepare` computes the amount in SQL, then the `payment-checkout`
 * function turns the prepared session into the provider's hosted page.
 */
export function createSupabaseDuesRepository(deps: SupabaseDeps): DuesRepository {
  const subject = (id: ID) => ({ type: 'dues_subject', id });
  const notFound = (id: ID) => Promise.reject(new NotFoundError('dues_subject', id));
  const optionalPerson = (person: ID | undefined) => person ?? null;
  const pageOf = (query: { limit?: number; offset?: number }) => ({
    p_limit: Math.min(Math.max(query.limit ?? DB_LIMITS.DUES_PAGE_MAX, 1), DB_LIMITS.DUES_PAGE_MAX),
    p_offset: Math.max(query.offset ?? 0, 0),
  });
  const overviewFilter = (filter: DuesOverviewQuery = {}) => ({
    ...(filter.chapterId ? { chapterId: filter.chapterId } : {}),
    ...(filter.from ? { from: filter.from } : {}),
    ...(filter.to ? { to: filter.to } : {}),
  });
  const membersFilter = (query: DuesMembersQuery) => ({
    ...(query.chapterId ? { chapterId: query.chapterId } : {}),
    ...(query.state ? { state: query.state } : {}),
    ...(query.q?.trim() ? { q: query.q.trim() } : {}),
  });
  const journalFilter = (query: PaymentsJournalQuery) => ({
    ...overviewFilter(query),
    ...(query.method ? { method: query.method } : {}),
    ...(query.state ? { state: query.state } : {}),
    ...(query.ledger ? { ledger: query.ledger } : {}),
  });
  const toAdjustment = (dto: { kind: string } & Omit<DuesAdjustment, 'kind'>): DuesAdjustment => ({
    ...dto,
    kind: dto.kind as AdjustmentKind,
  });

  return {
    async myOverview(person) {
      if (person !== undefined && !isUuid(person)) return notFound(person);
      const dto = await callRpc(
        deps,
        'dues_my_overview',
        { p_person: optionalPerson(person) },
        { entity: subject(person ?? 'self'), contract: duesMyOverviewSchema },
      );
      return { ...dto, adjustments: dto.adjustments.map(toAdjustment) };
    },

    setPlan(person, cadence) {
      if (person !== undefined && !isUuid(person)) return notFound(person);
      return callRpc(
        deps,
        'dues_set_plan',
        { p_person: optionalPerson(person), p_cadence: cadence },
        { audited: true, entity: subject(person ?? 'self'), contract: duesPlanSchema },
      );
    },

    overview(query = {}) {
      if (query.chapterId && !isUuid(query.chapterId)) return notFound(query.chapterId);
      return callRpc(
        deps,
        'dues_overview',
        { p_chapter: query.chapterId ?? null, p_from: query.from ?? null, p_to: query.to ?? null },
        { entity: subject(query.chapterId ?? 'scope'), contract: duesOverviewSchema },
      );
    },

    members(query = {}) {
      if (query.chapterId && !isUuid(query.chapterId)) return notFound(query.chapterId);
      return callRpc(
        deps,
        'dues_members',
        { p_filter: membersFilter(query), ...pageOf(query) },
        { entity: subject(query.chapterId ?? 'scope'), contract: duesMembersSchema },
      );
    },

    listPayments(query = {}) {
      if (query.chapterId && !isUuid(query.chapterId)) return notFound(query.chapterId);
      return callRpc(
        deps,
        'dues_payments_list',
        { p_filter: journalFilter(query), ...pageOf(query) },
        { entity: subject(query.chapterId ?? 'scope'), contract: duesPaymentsListSchema },
      );
    },

    async personLedger(person) {
      if (!isUuid(person)) return notFound(person);
      const dto = await callRpc(
        deps,
        'dues_person_ledger',
        { p_person: person },
        { entity: subject(person), contract: duesPersonLedgerSchema },
      );
      return { ...dto, adjustments: dto.adjustments.map(toAdjustment) };
    },

    recordPayment(input) {
      if (!isUuid(input.person)) return notFound(input.person);
      return callRpc(
        deps,
        'dues_record_payment',
        {
          p_person: input.person,
          p_ledger: input.ledger,
          p_method: input.method,
          p_amount_cents: input.amountCents,
          p_received_on: input.receivedOn,
          p_reference: input.reference?.trim() || null,
          p_note: input.note?.trim() || null,
          p_confirm_duplicate: input.confirmDuplicate ?? false,
        },
        { audited: true, entity: subject(input.person), contract: duesPaymentSchema },
      );
    },

    voidPayment(paymentId, reason) {
      if (!isUuid(paymentId)) return notFound(paymentId);
      return callRpc(
        deps,
        'dues_void_payment',
        { p_payment: paymentId, p_reason: reason.trim() },
        { audited: true, entity: subject(paymentId), contract: duesPaymentSchema },
      );
    },

    async adjust(input) {
      if (!isUuid(input.person)) return notFound(input.person);
      const dto = await callRpc(
        deps,
        'dues_adjust',
        {
          p_person: input.person,
          p_ledger: input.ledger,
          p_kind: input.kind,
          p_delta_cents: input.deltaCents,
          p_reason_code: input.reasonCode,
          p_note: input.note?.trim() || null,
        },
        { audited: true, entity: subject(input.person), contract: duesAdjustmentSchema },
      );
      return toAdjustment(dto);
    },

    setRates(input) {
      return callRpc(
        deps,
        'dues_set_rates',
        {
          p_effective_from: input.effectiveFrom,
          p_monthly_cents: input.monthlyCents,
          p_quarterly_cents: input.quarterlyCents,
          p_yearly_cents: input.yearlyCents,
        },
        {
          audited: true,
          entity: { type: 'dues_rates', id: input.effectiveFrom },
          contract: duesRatesSchema,
        },
      );
    },

    setSettings(input) {
      // Only the keys given are changed; `remindersFrom: null` is sent as null and clears the date.
      const settings = Object.fromEntries(
        Object.entries(input).filter(([, value]) => value !== undefined),
      );
      return callRpc(
        deps,
        'dues_set_settings',
        { p_settings: settings },
        {
          audited: true,
          entity: { type: 'dues_setting', id: 'settings' },
          contract: duesSettingsSchema,
        },
      );
    },

    exportRows(kind, filter) {
      if (filter?.chapterId && !isUuid(filter.chapterId)) return notFound(filter.chapterId);
      // Audited on the server (one dues.exported row per call), without a request id: no retry.
      return callRpc(
        deps,
        'dues_export',
        { p_kind: kind, p_filter: overviewFilter(filter) },
        { entity: subject(filter?.chapterId ?? 'scope'), contract: duesExportSchema },
      );
    },

    checkoutPrepare(person, ledger, aheadMonths) {
      if (person !== undefined && !isUuid(person)) return notFound(person);
      return callRpc(
        deps,
        'dues_checkout_prepare',
        { p_person: optionalPerson(person), p_ledger: ledger, p_ahead_months: aheadMonths },
        { audited: true, entity: subject(person ?? 'self'), contract: duesCheckoutSchema },
      );
    },

    async receipt(paymentId) {
      if (!isUuid(paymentId)) return notFound(paymentId);
      const dto = await callRpc(
        deps,
        'dues_receipt_get',
        { p_payment: paymentId },
        { entity: subject(paymentId), contract: duesReceiptSchema },
      );
      return dto as Receipt;
    },

    startCheckout(sessionId) {
      if (!isUuid(sessionId)) return notFound(sessionId);
      return invokeFunction(deps, 'payment-checkout', { sessionId }, paymentCheckoutResponseSchema);
    },
  };
}
