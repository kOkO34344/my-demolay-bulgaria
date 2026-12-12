import type { AccountStatus } from '@/domain';
import type { SettableAccountStatus } from '@/domain/rules/memberStatus';

/** The four buttons: suspend and expel, reactivate (back to active) and activate (pending only). */
export type MemberStatusAction = 'suspend' | 'expel' | 'reactivate' | 'activate';

export const STATUS_ACTION_TARGET: Record<MemberStatusAction, SettableAccountStatus> = {
  suspend: 'suspended',
  expel: 'expelled',
  reactivate: 'active',
  activate: 'active',
};

/** Which action moves a member in `from` to `next` (activating is only for pending accounts). */
export function statusActionFor(
  from: AccountStatus,
  next: SettableAccountStatus,
): MemberStatusAction {
  if (next === 'suspended') return 'suspend';
  if (next === 'expelled') return 'expel';
  return from === 'pending' ? 'activate' : 'reactivate';
}
