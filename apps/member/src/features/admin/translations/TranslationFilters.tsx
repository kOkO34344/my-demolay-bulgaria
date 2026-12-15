import { useTranslation } from 'react-i18next';

import { FilterSelect, SearchInput, type FilterOption } from '@/components/common';
import { Button } from '@/components/ui/button';
import { LOCALES, TRANSLATABLE_ENTITY_TYPES } from '@/domain';
import { labelKeys } from '@/i18n/public';

import {
  hasActiveTranslationFilters,
  STATE_FILTERS,
  TRANSLATION_SEARCH_MAX,
  type TranslationUrlState,
} from './translationView';

export interface TranslationFiltersProps {
  state: TranslationUrlState;
  /** Changing any filter resets the page; the page owns that rule. */
  onChange: (patch: Partial<TranslationUrlState>) => void;
  onClear: () => void;
}

/** Search and filters of the queue. Everything lives in the URL (see translationView.ts). */
export function TranslationFilters({ state, onChange, onClear }: TranslationFiltersProps) {
  const { t } = useTranslation();

  const stateOptions: FilterOption<TranslationUrlState['state']>[] = STATE_FILTERS.map((value) => ({
    value,
    label:
      value === 'work'
        ? t('adminTranslations.filters.work')
        : value === 'all'
          ? t('adminTranslations.filters.allStates')
          : t(labelKeys.translationState(value)),
  }));
  const typeOptions: FilterOption<TranslationUrlState['type']>[] = [
    { value: 'all', label: t('adminTranslations.filters.allTypes') },
    ...TRANSLATABLE_ENTITY_TYPES.map((type) => ({
      value: type,
      label: t(`adminTranslations.types.${type}`),
    })),
  ];
  const localeOptions: FilterOption<TranslationUrlState['locale']>[] = [
    { value: 'all', label: t('adminTranslations.filters.allLanguages') },
    ...LOCALES.map((locale) => ({ value: locale, label: t(labelKeys.language(locale)) })),
  ];

  return (
    <search aria-label={t('adminTranslations.filters.label')} className="grid gap-3 sm:grid-cols-3">
      <SearchInput
        className="sm:col-span-3"
        value={state.q}
        onChange={(q) => onChange({ q: q.trim().slice(0, TRANSLATION_SEARCH_MAX) })}
        label={t('adminTranslations.search.label')}
        placeholder={t('adminTranslations.search.placeholder')}
      />
      <FilterSelect
        label={t('adminTranslations.filters.state')}
        value={state.state}
        onValueChange={(value) => onChange({ state: value })}
        options={stateOptions}
      />
      <FilterSelect
        label={t('adminTranslations.filters.type')}
        value={state.type}
        onValueChange={(type) => onChange({ type })}
        options={typeOptions}
      />
      <FilterSelect
        label={t('adminTranslations.filters.language')}
        value={state.locale}
        onValueChange={(locale) => onChange({ locale })}
        options={localeOptions}
      />
      {hasActiveTranslationFilters(state) ? (
        <Button variant="ghost" className="justify-self-start" onClick={onClear}>
          {t('common.actions.clearFilters')}
        </Button>
      ) : null}
    </search>
  );
}
