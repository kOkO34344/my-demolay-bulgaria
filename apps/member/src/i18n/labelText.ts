import type { Locale, LocalizedText } from '@/domain';

import { formatDate, formatDateTime } from './format';
import { buildResources, type TranslationTree } from './resources';

/**
 * Texts in both languages for params that data layers put into notifications and audit summaries.
 * The mock and the Supabase adapter share them, so both read the same.
 */

let cache: Record<Locale, TranslationTree> | null = null;

function lookup(tree: TranslationTree, key: string): string | null {
  let node: string | TranslationTree | undefined = tree;
  for (const part of key.split('.')) {
    if (typeof node !== 'object') return null;
    node = node[part];
  }
  return typeof node === 'string' ? node : null;
}

/** The label behind an i18n key in both languages (the key itself when missing). */
export function localizedLabel(key: string): LocalizedText {
  cache ??= buildResources();
  return { en: lookup(cache.en, key) ?? key, bg: lookup(cache.bg, key) ?? key };
}

/** A date in both languages ("15 October 2026" / „15 октомври 2026 г.“). */
export function dateText(iso: string): LocalizedText {
  return { en: formatDate(iso, 'en', 'long'), bg: formatDate(iso, 'bg', 'long') };
}

/** A date and time in both languages. */
export function dateTimeText(iso: string): LocalizedText {
  return { en: formatDateTime(iso, 'en'), bg: formatDateTime(iso, 'bg') };
}
