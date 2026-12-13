import { useId } from 'react';
import { useTranslation } from 'react-i18next';

import { usePolicy } from '@/auth';
import { FilterSelect } from '@/components/common/FilterSelect';
import { SearchInput } from '@/components/common/SearchInput';
import { Label } from '@/components/ui/label';
import { Switch } from '@/components/ui/switch';
import {
  RESOURCE_CATEGORIES,
  RESOURCE_LANGUAGES,
  type ResourceCategory,
  type ResourceLanguage,
} from '@/domain';
import { labelKeys } from '@/i18n/labels';

export type ScopeFilter = 'all' | 'national' | 'chapter';

export interface ResourceFilterValues {
  search: string;
  category: ResourceCategory | 'all';
  language: ResourceLanguage | 'all';
  scope: ScopeFilter;
  archived: boolean;
}

export interface ResourceFiltersProps {
  values: ResourceFilterValues;
  onChange: (key: keyof ResourceFilterValues, value: string | boolean) => void;
}

/** Search, category, language, scope and (for people who may archive) the archived switch. */
export function ResourceFilters({ values, onChange }: ResourceFiltersProps) {
  const { t } = useTranslation();
  const policy = usePolicy();
  const switchId = useId();

  return (
    <div className="flex flex-col gap-3 sm:flex-row sm:flex-wrap sm:items-end">
      <SearchInput
        label={t('resources.filters.searchLabel')}
        placeholder={t('resources.filters.searchPlaceholder')}
        value={values.search}
        onChange={(value) => onChange('search', value.trim())}
        className="sm:w-64"
      />
      <FilterSelect
        label={t('resources.filters.category')}
        value={values.category}
        onValueChange={(value) => onChange('category', value)}
        options={[
          { value: 'all', label: t('resources.filters.allCategories') },
          ...RESOURCE_CATEGORIES.map((value) => ({
            value,
            label: t(labelKeys.resourceCategory(value)),
          })),
        ]}
        className="sm:w-48"
      />
      <FilterSelect
        label={t('resources.filters.language')}
        value={values.language}
        onValueChange={(value) => onChange('language', value)}
        options={[
          { value: 'all', label: t('resources.filters.allLanguages') },
          ...RESOURCE_LANGUAGES.map((value) => ({
            value,
            label: t(labelKeys.resourceLanguage(value)),
          })),
        ]}
        className="sm:w-48"
      />
      <FilterSelect
        label={t('resources.filters.scope')}
        value={values.scope}
        onValueChange={(value) => onChange('scope', value)}
        options={[
          { value: 'all', label: t('resources.filters.allScopes') },
          { value: 'national', label: t('resources.filters.scopeNational') },
          { value: 'chapter', label: t('resources.filters.scopeChapter') },
        ]}
        className="sm:w-48"
      />
      {policy.can('resource.archive') ? (
        <div className="flex min-h-11 items-center gap-2">
          <Switch
            id={switchId}
            checked={values.archived}
            onCheckedChange={(checked) => onChange('archived', checked)}
          />
          <Label htmlFor={switchId}>{t('resources.filters.showArchived')}</Label>
        </div>
      ) : null}
    </div>
  );
}
