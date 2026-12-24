import { readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';

import { describe, expect, it } from 'vitest';

import { isValidIban } from '@/domain/rules/dues';

import {
  FOUNDATION_PAYMENT_DETAILS,
  FOUNDATION_RECEIPT_IDENTITY,
  cardPaymentsAvailable,
  foundationAddressLine,
} from './foundation';

const SRC = path.join(import.meta.dirname, '..');

function files(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const full = path.join(dir, name);
    return statSync(full).isDirectory() ? files(full) : [full];
  });
}

describe('the Foundation configuration', () => {
  it('holds a valid IBAN and the receipt identity', () => {
    expect(isValidIban(FOUNDATION_PAYMENT_DETAILS.iban)).toBe(true);
    expect(FOUNDATION_PAYMENT_DETAILS.bic).toBe('UNCRBGSF');
    expect(FOUNDATION_RECEIPT_IDENTITY.registrationNumber).toBe('207264054');
    expect(foundationAddressLine()).toBe(
      'гр. София, п.к. 1680, р-н Красно село, ж.к. Борово, ул. Невестина скала № 16',
    );
  });

  it('is the only file in src that names the IBAN', () => {
    const iban = FOUNDATION_PAYMENT_DETAILS.iban;
    const grouped = iban.replace(/(.{4})/g, '$1 ').trim();
    const offenders = files(SRC)
      .filter(
        (f) =>
          /\.(ts|tsx|json|css|html)$/.test(f) && !f.endsWith(path.join('config', 'foundation.ts')),
      )
      .filter((f) => {
        const text = readFileSync(f, 'utf8');
        return text.includes(iban) || text.includes(grouped);
      });
    expect(offenders).toEqual([]);
  });

  it('offers cards only when the build switch is on and the server is ready', () => {
    expect(cardPaymentsAvailable('on', 'ready')).toBe(true);
    expect(cardPaymentsAvailable('on', 'disabled')).toBe(false);
    expect(cardPaymentsAvailable('off', 'ready')).toBe(false);
    expect(cardPaymentsAvailable(undefined, 'ready')).toBe(false);
  });
});
