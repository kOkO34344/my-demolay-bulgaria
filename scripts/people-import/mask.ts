/** Console-safe forms of file content. Nothing read from a real file is printed whole. */

/** At most three characters and the length: `Abc…(12)`. */
export function maskCell(value: string): string {
  const chars = [...value.trim()];
  return `${chars.slice(0, 3).join('')}…(${chars.length})`;
}

/** Spreadsheet column letters for a zero-based index: 0 is A, 26 is AA. */
export function columnLetters(index: number): string {
  let n = index;
  let out = '';
  do {
    out = String.fromCharCode(65 + (n % 26)) + out;
    n = Math.floor(n / 26) - 1;
  } while (n >= 0);
  return out;
}
