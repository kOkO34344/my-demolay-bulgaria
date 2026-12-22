/**
 * Hand-off to the dues spec (M2f.6). M2d.3 ships this file as a stub with the two signatures that
 * `index.ts` calls; M2f.6 replaces the bodies and owns the file and its test.
 */
import type { LedgerImportV1 } from './types.ts';

export interface LegacyDuesEntry {
  demId: string;
  year: number;
  kind: string;
  amountMinor: number;
}

export type RpcSend = (fn: string, args: Record<string, unknown>) => Promise<unknown>;

/** Derives the old-debt entries from the matched ledger rows. Stub: derives nothing yet. */
export function deriveLegacyEntries(ledgerImports: LedgerImportV1[]): LegacyDuesEntry[] {
  void ledgerImports;
  return [];
}

/** Sends the entries to `service_dues_import_legacy`, keyed by DeM ID. Stub: sends nothing yet. */
export async function loadLegacyDues(args: {
  entries: LegacyDuesEntry[];
  batchId: string;
  send: RpcSend;
}): Promise<{ sent: number }> {
  void args;
  return { sent: 0 };
}
