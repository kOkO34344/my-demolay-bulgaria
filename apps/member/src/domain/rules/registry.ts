import type { ISODate, SyncExceptionKind, SyncResolutionAction } from '@/domain';

/**
 * Rules for the registry import (pure TypeScript, shared with the server).
 */

/**
 * Resolution actions offered for an exception kind. Display narrowing only: the database enforces
 * the one hard rule (an identity mismatch can only be kept as it is or decided manually).
 */
export function allowedResolutionActions(kind: SyncExceptionKind): SyncResolutionAction[] {
  switch (kind) {
    case 'unmapped_position':
      return ['map_position', 'keep_local', 'manual'];
    case 'duplicate_member':
      return ['keep_local', 'accept_external', 'manual'];
    case 'unknown_chapter':
      return ['assign_chapter', 'manual'];
    case 'conflict':
      return ['accept_external', 'keep_local', 'manual'];
    case 'left_registry':
    case 'missing_consent':
      return ['keep_local', 'manual'];
    case 'identity_mismatch':
      return ['keep_local', 'manual'];
  }
}

/** Resolutions that change data (the others only record the decision). */
export const DATA_CHANGING_RESOLUTIONS: readonly SyncResolutionAction[] = [
  'map_position',
  'assign_chapter',
];

const pad = (n: number): string => String(n).padStart(2, '0');

/** Real calendar date check. */
function validDate(year: number, month: number, day: number): boolean {
  if (year < 1900 || year > 2200 || month < 1 || month > 12 || day < 1) return false;
  const last = new Date(Date.UTC(year, month, 0)).getUTCDate();
  return day <= last;
}

/** Accepts `YYYY-MM-DD`, `DD.MM.YYYY` and `DD/MM/YYYY`; returns an ISO date or null. */
export function normalizeRegistryDate(text: string): ISODate | null {
  const value = text.trim();
  let year: number;
  let month: number;
  let day: number;
  let match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (match) {
    [year, month, day] = [Number(match[1]), Number(match[2]), Number(match[3])];
  } else {
    match = /^(\d{1,2})[./](\d{1,2})[./](\d{4})$/.exec(value);
    if (!match) return null;
    [day, month, year] = [Number(match[1]), Number(match[2]), Number(match[3])];
    if (value.includes('.') && value.includes('/')) return null;
  }
  return validDate(year, month, day) ? `${year}-${pad(month)}-${pad(day)}` : null;
}

function normalizeName(value: string): string {
  return value.normalize('NFC').trim().toLocaleLowerCase('en');
}

/**
 * Stand-in for the identity key. Production computes SHA-256 over the same normalised inputs
 * (M3 decision 18); the mock stays synchronous and uses a deterministic 64-bit non-cryptographic
 * hash with a constant demo salt. That is NOT safe against offline guessing of birth dates, so it
 * only ever sees fictional data (see DECISIONS.md, "M2c review round 1"). Never put the salt in
 * the audit log.
 */
export function identityKey(
  demId: string,
  birthDate: ISODate,
  lastName: string,
  salt: string,
): string {
  const input = `${salt}\u0000${demId.trim().toUpperCase()}\u0000${birthDate}\u0000${normalizeName(lastName)}`;
  return hashText(input);
}

/** Deterministic 64-bit style hash (two 32-bit lanes) as 16 lowercase hex characters. Not a security primitive. */
export function hashText(input: string): string {
  let h1 = 0xdeadbeef;
  let h2 = 0x41c6ce57;
  for (let i = 0; i < input.length; i += 1) {
    const code = input.charCodeAt(i);
    h1 = Math.imul(h1 ^ code, 2654435761);
    h2 = Math.imul(h2 ^ code, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return `${(h2 >>> 0).toString(16).padStart(8, '0')}${(h1 >>> 0).toString(16).padStart(8, '0')}`;
}

/** Is the person at least 18 on `now` (calendar comparison on the ISO date). */
export function isRegistryAdult(birthDate: ISODate, now: Date): boolean {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(birthDate);
  if (!match) return false;
  const eighteenth = `${Number(match[1]) + 18}-${match[2]}-${match[3]}`;
  return eighteenth <= now.toISOString().slice(0, 10);
}

/** Header names that look like contact data: the file is refused. */
export const CONTACT_HEADER_PATTERN = /e-?mail|phone|tel|gsm|mobile|address|адрес|телефон|имейл/i;
