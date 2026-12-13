import { useTranslation } from 'react-i18next';

import { FilterSelect } from '@/components/common/FilterSelect';
import type { ID } from '@/domain';

export interface ChapterSwitcherProps {
  value: ID;
  /** Chapters the viewer may read, with translated names. */
  options: ReadonlyArray<{ id: ID; label: string }>;
  onChange: (chapterId: ID) => void;
}

/** National chapter switcher: shown only when the viewer can read more than one chapter. */
export function ChapterSwitcher({ value, options, onChange }: ChapterSwitcherProps) {
  const { t } = useTranslation();
  return (
    <div className="flex flex-col gap-1">
      <FilterSelect
        label={t('chapter.switcher.label')}
        value={value}
        onValueChange={onChange}
        options={options.map((option) => ({ value: option.id, label: option.label }))}
        className="sm:w-72"
        triggerClassName="sm:w-72"
      />
      <p className="text-sm text-muted-foreground">{t('chapter.switcher.hint')}</p>
    </div>
  );
}
