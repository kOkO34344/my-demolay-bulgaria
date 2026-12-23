import { useTranslation } from 'react-i18next';

import { FilterSelect, SearchInput } from '@/components/common';
import { Button } from '@/components/ui/button';
import type { Chapter } from '@/domain';
import { CLAIM_STATES, PERSON_MEMBER_TYPES, WAVE_NUMBERS } from '@/domain/types/people';
import { labelKeys } from '@/i18n/labels';
import { useLocalized } from '@/i18n/public';

import type { PeopleUrlState, PeopleView, PeopleWaveFilter } from '../peopleQuery';

export interface PeopleFiltersProps {
  state: PeopleUrlState;
  onChange: (patch: Partial<PeopleUrlState>) => void;
  onClear: () => void;
  active: boolean;
  chapters: Chapter[];
}

/** Search, chapter, member type, claim state, wave and the "No email" view. All of it is in the URL. */
export function PeopleFilters({ state, onChange, onClear, active, chapters }: PeopleFiltersProps) {
  const { t } = useTranslation();
  const { text } = useLocalized();
  const all = t('common.labels.all');

  return (
    <div className="flex flex-col gap-3" role="search" aria-label={t('adminPeople.filters.label')}>
      <SearchInput
        value={state.q}
        onChange={(q) => onChange({ q })}
        label={t('adminPeople.filters.search')}
        placeholder={t('adminPeople.filters.searchPlaceholder')}
        className="w-full max-w-md"
      />
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
        <FilterSelect
          label={t('adminPeople.filters.chapter')}
          value={state.chapter}
          onValueChange={(chapter) => onChange({ chapter })}
          options={[
            { value: 'all', label: all },
            ...chapters
              .filter((chapter) => (chapter.kind ?? 'chapter') === 'chapter')
              .map((chapter) => ({ value: chapter.id, label: text(chapter.name) })),
          ]}
        />
        <FilterSelect
          label={t('adminPeople.filters.type')}
          value={state.type}
          onValueChange={(type) => onChange({ type })}
          options={[
            { value: 'all', label: all },
            ...PERSON_MEMBER_TYPES.map((value) => ({
              value,
              label: t(labelKeys.memberType(value)),
            })),
          ]}
        />
        <FilterSelect
          label={t('adminPeople.filters.claim')}
          value={state.claim}
          onValueChange={(claim) => onChange({ claim })}
          options={[
            { value: 'all', label: all },
            ...CLAIM_STATES.map((value) => ({ value, label: t(labelKeys.claimState(value)) })),
          ]}
        />
        <FilterSelect<`${PeopleWaveFilter}`>
          label={t('adminPeople.filters.wave')}
          value={`${state.wave}`}
          onValueChange={(wave) =>
            onChange({
              wave: wave === 'all' || wave === 'none' ? wave : (Number(wave) as PeopleWaveFilter),
            })
          }
          options={[
            { value: 'all', label: all },
            { value: 'none', label: t('adminPeople.noWave') },
            ...WAVE_NUMBERS.map((wave) => ({
              value: `${wave}` as `${PeopleWaveFilter}`,
              label: t('adminPeople.waveNumber', { wave }),
            })),
          ]}
        />
        <FilterSelect<PeopleView>
          label={t('adminPeople.filters.view')}
          value={state.view}
          onValueChange={(view) => onChange({ view })}
          options={[
            { value: 'all', label: t('adminPeople.filters.viewAll') },
            { value: 'noEmail', label: t('adminPeople.filters.viewNoEmail') },
          ]}
        />
      </div>
      {active ? (
        <Button type="button" variant="outline" size="sm" className="self-start" onClick={onClear}>
          {t('common.actions.clearFilters')}
        </Button>
      ) : null}
    </div>
  );
}
