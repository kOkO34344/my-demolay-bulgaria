/**
 * CSV writer (RFC 4180) for the files the app builds in the browser. Pure TypeScript.
 *
 * Formula injection: a cell that starts with `=`, `+`, `-`, `@`, tab or carriage return would be
 * run as a formula by spreadsheet programs, so it is prefixed with a single quote (M3 decision 25).
 * A cell that already starts with a quote followed by such a character is left as it is.
 */

const FORMULA_START = /^[=+\-@\t\r]/;

/** Prefixes a cell that a spreadsheet could read as a formula. */
export function csvSafeCell(value: string): string {
  return FORMULA_START.test(value) ? `'${value}` : value;
}

function quote(cell: string): string {
  return /[",\r\n]/.test(cell) ? `"${cell.replaceAll('"', '""')}"` : cell;
}

/**
 * Builds the file text: every cell is made formula-safe, then quoted when it holds a comma, a quote
 * or a line break. Lines end with CRLF. A leading BOM is added by the caller, not here.
 */
export function toCsv(rows: string[][]): string {
  return rows.map((row) => row.map((cell) => quote(csvSafeCell(cell))).join(',')).join('\r\n');
}
