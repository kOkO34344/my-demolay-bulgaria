/** Phone numbers of the import: one clean form, so the same number written two ways is one number. */

export interface NormalizedPhone {
  /** `+359XXXXXXXXX` for a Bulgarian number, `+<digits>` for another country, else the cleaned text. */
  value: string;
  /** False when the text does not fit any known shape: it stays as cleaned text. */
  clear: boolean;
}

/** Excel marks a text cell with a leading apostrophe. */
export function stripLeadingApostrophe(text: string): string {
  return /^['\u2019\u2018]/.test(text) ? text.slice(1) : text;
}

const BG = '+359';
/** Another country's number: at most 15 digits (E.164), at least 8, no leading 0. */
const FOREIGN = /^[1-9]\d{7,14}$/;

/**
 * Normalises one phone cell.
 * - A leading apostrophe is dropped; spaces, dashes, dots, brackets and slashes are removed.
 * - `+359…`, `00359…`, `0XXXXXXXXX` (10 digits) and `359XXXXXXXXX` (12 digits) become `+359XXXXXXXXX`;
 *   a trunk `0` right after `+359` is dropped. A 9-digit number starting with 8 or 9 (the ledger,
 *   where Excel dropped the leading 0) becomes `+359XXXXXXXXX`.
 * - Another country's `+…` (or `00…`) number is kept as `+<digits>`.
 * - Anything else stays as the cleaned text and is not `clear`.
 * An empty cell gives an empty, clear value.
 */
export function normalizePhone(text: string): NormalizedPhone {
  const cleaned = stripLeadingApostrophe(text.trim())
    .replace(/[\s\u00a0\-–.()[\]/]/g, '')
    .trim();
  if (cleaned === '') return { value: '', clear: true };
  const ok = (value: string): NormalizedPhone => ({ value, clear: true });
  const bad: NormalizedPhone = { value: cleaned, clear: false };

  let digits: string;
  let international = false;
  if (cleaned.startsWith('+')) {
    digits = cleaned.slice(1);
    international = true;
  } else if (cleaned.startsWith('00')) {
    digits = cleaned.slice(2);
    international = true;
  } else {
    digits = cleaned;
  }
  if (!/^\d+$/.test(digits)) return bad;

  if (international) {
    if (digits.startsWith('359')) {
      let national = digits.slice(3);
      if (national.length === 10 && national.startsWith('0')) national = national.slice(1);
      return /^\d{9}$/.test(national) ? ok(BG + national) : bad;
    }
    return FOREIGN.test(digits) ? ok(`+${digits}`) : bad;
  }
  if (/^0\d{9}$/.test(digits)) return ok(BG + digits.slice(1));
  if (/^359\d{9}$/.test(digits)) return ok(`+${digits}`);
  if (/^[89]\d{8}$/.test(digits)) return ok(BG + digits);
  return bad;
}

/** The form in which two phones are compared. */
export function comparablePhone(text: string): string {
  return normalizePhone(text).value;
}
