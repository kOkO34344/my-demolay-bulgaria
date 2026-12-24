import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';

import { repositories } from '@/data/registry';
import { idempotent } from '@/data/requestId';
import type { ID } from '@/domain';
import type {
  AdjustInput,
  Cadence,
  DuesExportKind,
  DuesMembersQuery,
  DuesOverviewQuery,
  Ledger,
  PaymentsJournalQuery,
  RatesInput,
  RecordPaymentInput,
  SettingsInput,
} from '@/domain/types/dues';

import { queryKeys } from './queryKeys';
import { invalidateDomains, type QueryOptions } from './utils';

/**
 * Dues hooks (M2f.2). Any write invalidates every dues query (`myDues`, `duesOverview`, `duesMembers`, the person ledgers and
 * receipts) plus the audit log and the notifications it may have produced.
 */
const AFFECTED = ['dues', 'audit', 'notifications'] as const;

/** The own ledger, or a linked child's. Key: dues.my(person) */
export function useMyDues(
  person?: ID,
  options?: QueryOptions<Awaited<ReturnType<typeof repositories.dues.myOverview>>>,
) {
  return useQuery({
    queryKey: queryKeys.dues.my(person),
    queryFn: () => repositories.dues.myOverview(person),
    ...options,
  });
}

export function useSetPlan() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (variables: { person?: ID; cadence: Cadence }) =>
      idempotent(() => repositories.dues.setPlan(variables.person, variables.cadence)),
    onSuccess: () => invalidateDomains(client, [...AFFECTED]),
  });
}

/** Totals, counts and the settings for readers. Key: dues.overview(query) */
export function useDuesOverview(
  query?: DuesOverviewQuery,
  options?: QueryOptions<Awaited<ReturnType<typeof repositories.dues.overview>>>,
) {
  return useQuery({
    queryKey: queryKeys.dues.overview(query),
    queryFn: () => repositories.dues.overview(query),
    ...options,
  });
}

/** The member table with its filters. Key: dues.members(query) */
export function useDuesMembers(
  query?: DuesMembersQuery,
  options?: QueryOptions<Awaited<ReturnType<typeof repositories.dues.members>>>,
) {
  return useQuery({
    queryKey: queryKeys.dues.members(query),
    queryFn: () => repositories.dues.members(query),
    ...options,
  });
}

/** The payments journal of the reader's scope. Key: dues.payments(query) */
export function usePaymentsJournal(
  query?: PaymentsJournalQuery,
  options?: QueryOptions<Awaited<ReturnType<typeof repositories.dues.listPayments>>>,
) {
  return useQuery({
    queryKey: queryKeys.dues.payments(query),
    queryFn: () => repositories.dues.listPayments(query),
    ...options,
  });
}

/** One person's full ledger for a reader. Key: dues.ledger(person) */
export function usePersonLedger(
  person: ID | null | undefined,
  options?: QueryOptions<Awaited<ReturnType<typeof repositories.dues.personLedger>>>,
) {
  return useQuery({
    ...options,
    queryKey: queryKeys.dues.ledger(person ?? ''),
    queryFn: () => repositories.dues.personLedger(person as ID),
    enabled: !!person && (options?.enabled ?? true),
  });
}

export function useRecordPayment() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (input: RecordPaymentInput) =>
      idempotent(() => repositories.dues.recordPayment(input)),
    onSuccess: () => invalidateDomains(client, [...AFFECTED]),
  });
}

export function useVoidPayment() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (variables: { paymentId: ID; reason: string }) =>
      idempotent(() => repositories.dues.voidPayment(variables.paymentId, variables.reason)),
    onSuccess: () => invalidateDomains(client, [...AFFECTED]),
  });
}

export function useAdjust() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (input: AdjustInput) => idempotent(() => repositories.dues.adjust(input)),
    onSuccess: () => invalidateDomains(client, [...AFFECTED]),
  });
}

/** The settings and the rate history, read from the overview (the server returns them there). */
export function useDuesSettings(
  options?: QueryOptions<Awaited<ReturnType<typeof repositories.dues.overview>>>,
) {
  const query = useDuesOverview(undefined, options);
  return { ...query, settings: query.data?.settings, rates: query.data?.rates };
}

export function useSetRates() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (input: RatesInput) => idempotent(() => repositories.dues.setRates(input)),
    onSuccess: () => invalidateDomains(client, [...AFFECTED]),
  });
}

export function useSetSettings() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (input: SettingsInput) => idempotent(() => repositories.dues.setSettings(input)),
    onSuccess: () => invalidateDomains(client, [...AFFECTED]),
  });
}

/** Rows for a CSV; the call writes the audit entry, so the screen asks only when the user pressed the button. */
export function useExportDues() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (variables: { kind: DuesExportKind; filter?: DuesOverviewQuery }) =>
      repositories.dues.exportRows(variables.kind, variables.filter),
    onSuccess: () => invalidateDomains(client, ['audit']),
  });
}

/** Prepares the card payment on the server, then asks for the hosted page address. The amount is never sent. */
export function useStartCheckout() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: async (variables: { person?: ID; ledger: Ledger; aheadMonths: number }) => {
      const prepared = await idempotent(() =>
        repositories.dues.checkoutPrepare(
          variables.person,
          variables.ledger,
          variables.aheadMonths,
        ),
      );
      const { url } = await repositories.dues.startCheckout(prepared.sessionId);
      return { ...prepared, url };
    },
    onSuccess: () => invalidateDomains(client, [...AFFECTED]),
  });
}

export function useReceipt(
  paymentId: ID | null | undefined,
  options?: QueryOptions<Awaited<ReturnType<typeof repositories.dues.receipt>>>,
) {
  return useQuery({
    ...options,
    queryKey: queryKeys.dues.receipt(paymentId ?? ''),
    queryFn: () => repositories.dues.receipt(paymentId as ID),
    enabled: !!paymentId && (options?.enabled ?? true),
  });
}
