import type {
  AccountStatus,
  LocalizedText,
  Locale,
  ParticipantVisibility,
  Permission,
  Role,
  Scope,
} from '@/domain';
import { dateText, dateTimeText, localizedLabel } from '@/i18n/labelText';
import { labelKeys } from '@/i18n/labels';

/**
 * Bilingual labels for server-generated message params (notifications, audit summaries). The mock
 * backend reads the same translation resources as the UI so params like a role name render in the
 * reader's language — the FastAPI backend will do the same with its own catalogue.
 */

export const roleLabel = (role: Role | null): LocalizedText =>
  localizedLabel(role === null ? labelKeys.noRole : labelKeys.role(role));

export const permissionLabel = (permission: Permission): LocalizedText =>
  localizedLabel(labelKeys.permission(permission));

export const accountStatusLabel = (status: AccountStatus): LocalizedText =>
  localizedLabel(labelKeys.accountStatus(status));

export const participantVisibilityLabel = (visibility: ParticipantVisibility): LocalizedText =>
  localizedLabel(labelKeys.participantVisibility(visibility));

export const languageLabel = (lang: Locale): LocalizedText =>
  localizedLabel(labelKeys.language(lang));

/** "Chapter · Sveta Sofia Chapter" / "National". `nameOf` resolves chapter names. */
export function scopeLabel(
  scope: Scope,
  nameOf: (chapterId: string) => LocalizedText | null,
): LocalizedText {
  const level = localizedLabel(labelKeys.scopeLevel(scope.level));
  const names = (scope.chapterIds ?? [])
    .map((id) => nameOf(id))
    .filter((name): name is LocalizedText => name !== null);
  if (names.length === 0) return level;
  return {
    en: `${level.en} · ${names.map((n) => n.en).join(', ')}`,
    bg: `${level.bg} · ${names.map((n) => n.bg).join(', ')}`,
  };
}

export { dateText, dateTimeText, localizedLabel };
