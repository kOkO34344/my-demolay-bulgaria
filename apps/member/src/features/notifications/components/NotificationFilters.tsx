import { useTranslation } from 'react-i18next';

import { FilterSelect, type FilterOption } from '@/components/common/FilterSelect';
import { SegmentedFilter } from '@/components/common/SegmentedFilter';
import { NOTIFICATION_CATEGORIES, type NotificationCategory } from '@/domain';
import { labelKeys } from '@/i18n/labels';

export interface NotificationFiltersProps {
  filter: 'all' | 'unread';
  category: NotificationCategory | 'all';
  onFilterChange: (filter: 'all' | 'unread') => void;
  onCategoryChange: (category: NotificationCategory | 'all') => void;
}

/** All/Unread segmented control plus the category select. */
export function NotificationFilters({
  filter,
  category,
  onFilterChange,
  onCategoryChange,
}: NotificationFiltersProps) {
  const { t } = useTranslation();
  const options: FilterOption<NotificationCategory | 'all'>[] = [
    { value: 'all', label: t('notifications.filters.allCategories') },
    ...NOTIFICATION_CATEGORIES.map((value) => ({
      value,
      label: t(labelKeys.notificationCategory(value)),
    })),
  ];
  return (
    <div className="flex flex-col gap-3 sm:flex-row sm:items-end">
      <SegmentedFilter
        label={t('notifications.filters.showLabel')}
        value={filter}
        onValueChange={onFilterChange}
        fullWidth
        className="sm:w-auto"
        options={[
          { value: 'all', label: t('notifications.filters.all') },
          { value: 'unread', label: t('notifications.filters.unread') },
        ]}
      />
      <FilterSelect
        label={t('notifications.filters.categoryLabel')}
        value={category}
        onValueChange={onCategoryChange}
        options={options}
      />
    </div>
  );
}
