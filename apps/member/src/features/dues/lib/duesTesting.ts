/* eslint-disable no-restricted-imports -- test support: it builds the fictional golden ledger through the mock store */
import { applyGoldenDues, goldenId } from '@/data/mock/seed/duesGolden';
import { loadState, storeState } from '@/data/mock/services/dues';
import { db } from '@/data/store';
import type { ID } from '@/domain';
import { setClock } from '@/lib/clock';

/**
 * Test helpers of the dues pages (tests only): the clock in January 2027, the fictional golden ledger, and a golden person
 * claimed by a demo account so a page can open it. Never imported by a page.
 */
export const JAN_2027 = new Date('2027-01-10T09:00:00Z');

export function goldenLedger(): void {
  setClock(JAN_2027);
  applyGoldenDues(['ch-1', 'ch-2']);
}

/** Lets the demo account `userId` be the golden person `demId` (as a claimed registry record). */
export function claimGolden(demId: string, userId: ID): ID {
  const state = loadState();
  const person = state.people.find((p) => p.id === goldenId(demId));
  if (!person) throw new Error(`no golden person ${demId}`);
  person.claimedUserId = userId;
  storeState(state);
  return person.id;
}

/** Links a second child to the demo parent. */
export function linkChild(parentId: ID, childId: ID): void {
  const parent = db.get('members', parentId);
  if (!parent) throw new Error(`no member ${parentId}`);
  db.update('members', parentId, { linkedMemberIds: [...parent.linkedMemberIds, childId] });
}
