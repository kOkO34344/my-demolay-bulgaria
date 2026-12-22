/** The message language of a member; Bulgarian is the default (M4a decision 42). */
export type Language = 'bg' | 'en';

export function normalizeLanguage(value: unknown): Language {
  return typeof value === 'string' && value.trim().toLowerCase() === 'en' ? 'en' : 'bg';
}

/** A text stored in both languages, as `internal.loc` builds it. */
export interface Localized {
  en?: string | null;
  bg?: string | null;
}

/** The member's language, else the other one, else an empty string. */
export function pickLocalized(value: Localized, language: Language): string {
  const other: Language = language === 'bg' ? 'en' : 'bg';
  return value[language] || value[other] || '';
}
