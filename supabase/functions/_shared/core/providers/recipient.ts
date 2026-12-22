/**
 * One spelling per recipient, so the sink, the staging allow list and the log tags agree: addresses
 * are trimmed and lower cased, phone numbers are reduced to their digits (GoTrue stores them without
 * `+`).
 */
export function normalizeRecipient(value: string): string {
  const trimmed = value.trim();
  if (/^\+?[\d\s()-]+$/.test(trimmed)) return trimmed.replace(/\D/g, '');
  return trimmed.toLowerCase();
}
