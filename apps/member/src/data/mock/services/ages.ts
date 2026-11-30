import { db } from '@/data/store';
import { needsAdultApprovalForPublic } from '@/domain/rules/members';
import type { ID } from '@/domain';

/**
 * Adults among members, from the private date of birth (server-side only). Unknown birth dates
 * count as minors, so the public-site rule fails safe.
 */
export function isAdultUser(userId: ID, now: Date): boolean {
  const birthDate = db.get('members', userId)?.private.birthDate ?? null;
  return !needsAdultApprovalForPublic(birthDate, now);
}
