/**
 * Hand-off to the dues spec (M2f.6). M2d.3 shipped this file as a stub; M2f.0 widened its types
 * and the two call sites in `index.ts` (a person without a DeM ID keeps a key, and the loader has
 * an actor and a dry run); M2f.6 replaces only the bodies and owns the file and its test.
 */
import type { LedgerImportV1 } from './types.ts';

/** One ledger line for `service_dues_import_legacy` (amounts in the ledger's own currency). */
export interface LegacyDuesEntry {
  /** The DeM ID or, for a person without one, the import key (`ledger-row-<n>`), as `report.ts` prints it. */
  personKey: string;
  /** 2022 to 2026, or null for the opening debt. */
  year: number | null;
  kind: 'opening' | 'charge' | 'payment';
  /** Minor units (stotinki or cents) of `currency`. */
  amountMinor: number;
  currency: 'BGN' | 'EUR';
  note: string;
}

/** A matched ledger row with the key of the person it belongs to. */
export interface LegacyDuesPerson {
  personKey: string;
  ledger: LedgerImportV1;
}

export type RpcSend = (fn: string, args: Record<string, unknown>) => Promise<unknown>;

/** Derives the old-debt entries from the matched ledger rows. Stub: derives nothing yet. */
export function deriveLegacyEntries(people: LegacyDuesPerson[]): LegacyDuesEntry[] {
  void people;
  return [];
}

/** Sends the entries to `service_dues_import_legacy`, keyed by `personKey`. Stub: sends nothing yet. */
export async function loadLegacyDues(args: {
  entries: LegacyDuesEntry[];
  batchId: string;
  /** The administrator the audit rows are written for (`p_actor`). */
  actor: string;
  send: RpcSend;
  /** Counts only; writes nothing. */
  dryRun?: boolean;
}): Promise<{ sent: number; unmatched: number }> {
  void args;
  return { sent: 0, unmatched: 0 };
}
