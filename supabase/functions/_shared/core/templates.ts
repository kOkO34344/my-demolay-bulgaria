/** The system messages (codes, invitation, digest and alert wording), in both languages. */
import systemBg from '../templates/system.bg.json' with { type: 'json' };
import systemEn from '../templates/system.en.json' with { type: 'json' };

import type { Language } from './locale.ts';
import { interpolate } from './render.ts';

export type SystemTemplates = typeof systemEn;
export type SystemKey = keyof SystemTemplates;

export function loadSystemTemplates(language: Language): SystemTemplates {
  return language === 'en' ? systemEn : systemBg;
}

/** The fields of one system message, with `{{name}}` replaced (plain text, not escaped). */
export function renderSystem<K extends SystemKey>(
  key: K,
  language: Language,
  params: Record<string, unknown> = {},
): SystemTemplates[K] {
  const fields: Record<string, string> = loadSystemTemplates(language)[key];
  return Object.fromEntries(
    Object.entries(fields).map(([name, text]) => [name, interpolate(text, params, language)]),
  ) as SystemTemplates[K];
}
