/* eslint-disable no-restricted-imports -- test support: it binds a seeded person through the mock store */
import { db } from '@/data/store';
import type { ClaimStep } from '@/domain/types/people';

/**
 * Test helper: binds an unclaimed seeded (fictional) person record to a demo account, the way the
 * claim does, so `claims.mine()` answers for that account. The record's contact data lives on the
 * account, so `patch` can blank what the member should still be asked for.
 */
export function bindPerson(
  userId: string,
  options: {
    step?: ClaimStep;
    birthDate?: string | null;
    phone?: string | null;
    address?: string | null;
    corrections?: string | null;
  } = {},
): string {
  const person = db
    .list('personRecords')
    .find((row) => !row.claimedUserId && row.memberType === 'active' && row.demId);
  if (!person) throw new Error('no unclaimed seeded person');
  db.upsert('personRecords', {
    ...person,
    claimedUserId: userId,
    claimedAt: '2026-12-01T10:00:00.000Z',
    claimStep: options.step ?? 'confirm',
    corrections: options.corrections ?? null,
    addressLine: options.address === null ? null : person.addressLine,
    city: options.address === null ? null : person.city,
    postalCode: options.address === null ? null : person.postalCode,
  });
  db.update('members', userId, (member) => ({
    ...member,
    private: {
      ...member.private,
      birthDate: 'birthDate' in options ? (options.birthDate ?? null) : member.private.birthDate,
      phone: 'phone' in options ? (options.phone ?? null) : '+359 000 000 111',
      address: 'address' in options ? (options.address ?? null) : 'ul. Primerna 1, Exampleville',
    },
  }));
  return person.id;
}
