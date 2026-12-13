import { useTranslation } from 'react-i18next';

import {
  FilterSelect,
  SearchInput,
  SegmentedFilter,
  type FilterOption,
  type SegmentedOption,
} from '@/components/common';
import { Button } from '@/components/ui/button';
import { TICKET_CATEGORIES, TICKET_STATUSES } from '@/domain';

import {
  hasActiveHelpdeskFilters,
  type HelpdeskScope,
  type HelpdeskUrlState,
} from '../helpdeskQuery';

export interface TicketFiltersProps {
  scope: HelpdeskScope;
  state: HelpdeskUrlState;
  onChange: (patch: Partial<HelpdeskUrlState>) => void;
  onClear: () => void;
  /** Counts per status chip (undefined while loading: the chip shows no number). */
  counts: Partial<Record<HelpdeskUrlState['status'], number>>;
}

/** Status chips, plus category and text search in the queue. Everything lives in the URL. */
export function TicketFilters({ scope, state, onChange, onClear, counts }: TicketFiltersProps) {
  const { t } = useTranslation();
  const queue = scope === 'queue';

  const statusOptions: SegmentedOption<HelpdeskUrlState['status']>[] = [
    ...(queue
      ? []
      : [{ value: 'all' as const, label: t('helpdesk.statusFilter.all'), count: counts.all }]),
    ...TICKET_STATUSES.map((status) => ({
      value: status,
      label: t(`helpdesk.status.${status}`),
      count: counts[status],
    })),
    ...(queue
      ? [{ value: 'all' as const, label: t('helpdesk.statusFilter.all'), count: counts.all }]
      : []),
  ].map((option) =>
    option.count === undefined ? { value: option.value, label: option.label } : option,
  );

  const categoryOptions: FilterOption<HelpdeskUrlState['category']>[] = [
    { value: 'all', label: t('helpdesk.queue.allCategories') },
    ...TICKET_CATEGORIES.map((category) => ({
      value: category,
      label: t(`helpdesk.categories.${category}`),
    })),
  ];

  return (
    <search
      aria-label={queue ? t('helpdesk.queue.filters') : t('helpdesk.statusFilter.label')}
      className="flex flex-col gap-3"
    >
      <SegmentedFilter
        label={t('helpdesk.statusFilter.label')}
        value={state.status}
        onValueChange={(status) => onChange({ status })}
        options={statusOptions}
      />
      {queue ? (
        <div className="grid gap-3 sm:grid-cols-2">
          <SearchInput
            value={state.q}
            onChange={(q) => onChange({ q })}
            label={t('helpdesk.queue.searchLabel')}
            placeholder={t('helpdesk.queue.searchPlaceholder')}
          />
          <FilterSelect
            label={t('helpdesk.queue.category')}
            value={state.category}
            onValueChange={(category) => onChange({ category })}
            options={categoryOptions}
          />
        </div>
      ) : null}
      {hasActiveHelpdeskFilters(state, scope) ? (
        <Button variant="ghost" className="self-start" onClick={onClear}>
          {t('common.actions.clearFilters')}
        </Button>
      ) : null}
    </search>
  );
}
