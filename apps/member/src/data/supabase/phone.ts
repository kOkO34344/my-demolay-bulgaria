/**
 * `+359 88 123 4567`, `00359881234567` and `0881234567` to `+359881234567` (E.164, what SQL and
 * GoTrue accept). The app is for Bulgaria, so a number with a single leading zero is Bulgarian.
 * Anything else is passed on as typed, and SQL answers with the phone format message.
 */
export function normalizePhone(value: string): string {
  const trimmed = value.trim();
  const compact = trimmed.replace(/[\s()-]/g, '');
  if (compact.startsWith('+')) return compact;
  if (compact.startsWith('00')) return `+${compact.slice(2)}`;
  if (/^0[1-9]/.test(compact)) return `+359${compact.slice(1)}`;
  return compact;
}
