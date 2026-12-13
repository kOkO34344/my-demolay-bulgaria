import type { Locale } from '@/domain';
import { OBLIGATORY_DAYS, isObligatoryDayId } from '@/domain/rules/obligatoryDays';
import { labelKeys } from '@/i18n/labels';

import type { EventFormValues } from './eventForm';

type Translate = (key: string, locale: Locale) => string;

/**
 * Editor defaults for `/events/new?day=<id>`: the day's suggested category, the tag, and the title
 * and summary in both languages. Returns null for an unknown id, so the caller ignores the param.
 */
export function prefillFromDay(
  dayId: string | null | undefined,
  translate: Translate,
): Pick<EventFormValues, 'category' | 'obligatoryDay' | 'translations'> | null {
  if (!isObligatoryDayId(dayId)) return null;
  const day = OBLIGATORY_DAYS.find((d) => d.id === dayId);
  if (!day) return null;
  const one = (locale: Locale) => ({
    title: translate(labelKeys.obligatoryDay(dayId), locale),
    summary: translate(`obligatoryDays.days.${dayId}.purpose`, locale),
    description: '',
  });
  return {
    category: day.suggestedCategory,
    obligatoryDay: dayId,
    translations: { en: one('en'), bg: one('bg') },
  };
}
