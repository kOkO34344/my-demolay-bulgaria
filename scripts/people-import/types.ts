/** Shared shapes of the import script (M2d.3). */

export interface CsvColumn {
  header: string;
  /** `core.<column>` (person_records), `restricted.<column>` (person_restricted) or `extra`. */
  target: string;
  degree?: string;
}

export interface ColumnsConfig {
  csv: { expectedCount: number; required: string[]; columns: CsvColumn[] };
  ledger: { sheet: string; blockLabelPattern: string; headers: string[] };
  ledgerNameColumn: string | null;
}

export interface ChapterCodeEntry {
  name: string;
  city: string | null;
  kind: 'chapter' | 'at_large' | 'national_staff';
}

export interface ChapterCodes {
  codes: Record<string, ChapterCodeEntry>;
}

/** A problem located by line and column header only: never the cell value. */
export interface CellIssue {
  line: number;
  column: string;
  problem: string;
}

export interface CsvPersonRow {
  line: number;
  /** Cells by the header text of the file. */
  cells: Record<string, string>;
}

export interface LedgerYear {
  admission?: number;
  months: Record<string, number | null>;
  paidMinor: number | null;
  dueMinor: number | null;
  raw: { admission: string; months: Record<string, string>; paid: string; due: string };
}

export interface LedgerFields {
  city: string;
  active: string;
  birthDate?: string;
  phone?: string;
  email?: string;
  requestedOn?: string;
  admittedOn?: string;
  office?: string;
  guarantor?: string;
  lodge?: string;
  orient?: string;
  phone2?: string;
  emails?: string;
}

/** The matched ledger row exactly as read; pinned for the dues spec (M2f.6). */
export interface LedgerImportV1 {
  version: 1;
  sheet: string;
  row: number;
  key: { demId: string | null };
  fields: LedgerFields;
  oldDebtMinor: number | null;
  oldDebtRaw: string;
  years: Record<string, LedgerYear>;
}

export interface LedgerRow {
  /** The row number in the exported sheet (1-based line of the record). */
  row: number;
  demId: string | null;
  /** The ledger name, only when `ledgerNameColumn` is configured. */
  name: string | null;
  ledger: LedgerImportV1;
  /** Differences between year blocks for identity and contact columns. */
  blockDifferences: { field: string; earlier: string; later: string }[];
}

export interface Overrides {
  exclude: string[];
  set: Record<string, Record<string, unknown>>;
  match: Record<string, string>;
  create: string[];
}

export interface PersonPayload {
  core: Record<string, unknown>;
  restricted: Record<string, unknown>;
  extraColumns: Record<string, string>;
  sourceHash: string;
  ledger?: LedgerImportV1;
}
