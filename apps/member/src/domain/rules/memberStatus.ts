import type { AccountStatus } from '@/domain';

/**
 * Account status transitions (docs/ROLES-AND-PERMISSIONS.md §5). Pure rules: WHO may act stays in
 * `canChangeMemberStatus` (auth/policy.ts), which delegates here for WHAT is a valid move.
 *
 *   active    -> suspended | expelled
 *   suspended -> active | expelled
 *   expelled  -> active                (`system.manage` only, as `set_member_status`)
 *   anything  -> pending               never
 *   pending   -> anything              never here (verification is the only way out of pending)
 */

/** The statuses an administrator may set (pending only ever arises from signup). */
export const SETTABLE_ACCOUNT_STATUSES = ['active', 'suspended', 'expelled'] as const;
export type SettableAccountStatus = (typeof SETTABLE_ACCOUNT_STATUSES)[number];

export interface StatusTransitionContext {
  /** The actor holds `system.manage` (the only exemption from the expelled and rank rules). */
  national: boolean;
  /** Kept for callers; verification no longer goes through the status change (alignment A2). */
  verifier: boolean;
}

const TRANSITIONS: Record<AccountStatus, readonly SettableAccountStatus[]> = {
  active: ['suspended', 'expelled'],
  suspended: ['active', 'expelled'],
  expelled: ['active'],
  pending: [],
};

/** Whether the structural move is part of the table, whoever the actor is. */
export function isKnownTransition(from: AccountStatus, to: AccountStatus): boolean {
  return (TRANSITIONS[from] as readonly AccountStatus[]).includes(to);
}

/** Whether `from -> to` is valid for an actor with this context. */
export function isStatusTransitionAllowed(
  from: AccountStatus,
  to: AccountStatus,
  context: StatusTransitionContext,
): boolean {
  if (!isKnownTransition(from, to)) return false;
  if (from === 'expelled') return context.national;
  return true;
}

/** The statuses the actor may move a member in `from` to (empty when none). */
export function allowedNextStatuses(
  from: AccountStatus,
  context: StatusTransitionContext,
): SettableAccountStatus[] {
  return TRANSITIONS[from].filter((to) => isStatusTransitionAllowed(from, to, context));
}
