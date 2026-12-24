import { toCsv } from '@/domain/rules/csvWrite';
import type { DuesExportRow } from '@/domain/types/dues';

export const BOM = '\uFEFF';
export const EXPORT_CAP = 5000;

/** The CSV text of an export: a header row from the column names, then one row per entry (formula-safe by `toCsv`). */
export function duesCsv(rows: readonly DuesExportRow[]): string {
  const first = rows[0];
  if (!first) return '';
  const columns = Object.keys(first);
  return toCsv([
    columns,
    ...rows.map((row) =>
      columns.map((c) => (row[c] === null || row[c] === undefined ? '' : String(row[c]))),
    ),
  ]);
}
