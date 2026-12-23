import {
  PERMISSIONS,
  ROLES,
  SCOPE_LEVELS,
  type AccountStatus,
  type LocalizedMessage,
  type LocalizedText,
  type MessageParam,
  type Permission,
  type Role,
  type ScopeLevel,
} from '@/domain';
import { dateText, localizedLabel } from '@/i18n/labelText';
import { labelKeys } from '@/i18n/labels';

/**
 * SQL stores codes and ISO times in the params of notifications and audit summaries; the mock stores
 * ready labels. This turns the database's params into the same texts. Only the params named below are
 * touched, and only when the value is a known code, so text written by a person stays as it is.
 * The emails do the same (supabase/functions/_shared/core/notificationEmail.ts).
 */

const ACCOUNT_STATUSES: readonly AccountStatus[] = ['active', 'suspended', 'pending', 'expelled'];

const ISO_TIMESTAMP = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:?\d{2})$/;

function includes<T extends string>(list: readonly T[], value: string): value is T {
  return (list as readonly string[]).includes(value);
}

function readable(key: string, name: string, value: string): LocalizedText | null {
  switch (name) {
    case 'role':
      // SQL writes '' when a mapping leaves a member without a role.
      if (value === '') return localizedLabel(labelKeys.noRole);
      return includes<Role>(ROLES, value) ? localizedLabel(labelKeys.role(value)) : null;
    case 'scope':
      return includes<ScopeLevel>(SCOPE_LEVELS, value)
        ? localizedLabel(labelKeys.scopeLevel(value))
        : null;
    case 'permission':
      return includes<Permission>(PERMISSIONS, value)
        ? localizedLabel(labelKeys.permission(value))
        : null;
    case 'status':
      // Only this summary's status is an account status.
      return key === 'messages.audit.memberStatusChanged' && includes(ACCOUNT_STATUSES, value)
        ? localizedLabel(labelKeys.accountStatus(value))
        : null;
    case 'reason':
      // The one reason the database writes itself; every other one is a person's text.
      return key === 'messages.audit.roleRemoved' && value === 'mapping_changed'
        ? localizedLabel('messages.audit.reasonMappingChanged')
        : null;
    case 'start':
    case 'end':
      return ISO_TIMESTAMP.test(value) && !Number.isNaN(Date.parse(value)) ? dateText(value) : null;
    default:
      return null;
  }
}

/** Why a role ended, as a person wrote it. The codes SQL writes itself say nothing the row does not. */
export function writtenReason(reason: string | null): string | null {
  return reason === 'mapping_changed' || reason === 'account_locked' ? null : reason;
}

export function labelMessage(message: LocalizedMessage): LocalizedMessage {
  if (message.kind !== 'key' || !message.params) return message;
  const params: Record<string, MessageParam> = {};
  for (const [name, value] of Object.entries(message.params)) {
    params[name] =
      typeof value === 'string' ? (readable(message.key, name, value) ?? value) : value;
  }
  return { ...message, params };
}
