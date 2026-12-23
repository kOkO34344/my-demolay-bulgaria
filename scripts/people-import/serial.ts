/**
 * Excel serial date to ISO date (1900 date system, M2d.3 rule 5).
 * Day 1 is 1900-01-01. Excel counts a 1900-02-29 that never existed (serial 60), so serial 61 is
 * 1900-03-01. A fractional part (a time of day) is dropped. A value outside 1 to 80000, and the
 * phantom serial 60, are unreadable and return null.
 */
export const SERIAL_MIN = 1;
export const SERIAL_MAX = 80000;

const DAY_MS = 86_400_000;

export function serialToIso(serial: number): string | null {
  if (!Number.isFinite(serial)) return null;
  const day = Math.floor(serial);
  if (day < SERIAL_MIN || day > SERIAL_MAX || day === 60) return null;
  // Before the phantom day the epoch is 1899-12-31; after it, 1899-12-30.
  const epoch = day < 60 ? Date.UTC(1899, 11, 31) : Date.UTC(1899, 11, 30);
  return new Date(epoch + day * DAY_MS).toISOString().slice(0, 10);
}

/** True for a cell that is only digits with an optional decimal part (an Excel serial candidate). */
export function looksLikeSerial(text: string): boolean {
  return /^\d{1,6}(\.\d+)?$/.test(text.trim());
}
