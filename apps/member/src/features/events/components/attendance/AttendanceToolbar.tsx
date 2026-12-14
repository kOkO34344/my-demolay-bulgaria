import { useTranslation } from 'react-i18next';

import { SearchInput } from '@/components/common/SearchInput';
import { Button } from '@/components/ui/button';

/** Long Bulgarian labels must wrap instead of widening the page on phones. */
const WRAP = 'h-auto min-h-9 max-w-full whitespace-normal py-2 text-center';

/** Name filter with an announced count, and the bulk actions. */
export function AttendanceToolbar({
  query,
  onQueryChange,
  shown,
  canEdit,
  canMarkGoing,
  canMarkAbsent,
  dirty,
  onMarkGoing,
  onMarkAbsent,
  onDiscard,
}: {
  query: string;
  onQueryChange: (value: string) => void;
  shown: number;
  canEdit: boolean;
  canMarkGoing: boolean;
  canMarkAbsent: boolean;
  dirty: boolean;
  onMarkGoing: () => void;
  onMarkAbsent: () => void;
  onDiscard: () => void;
}) {
  const { t } = useTranslation();
  return (
    <div className="flex flex-col gap-3">
      <SearchInput
        value={query}
        onChange={onQueryChange}
        label={t('attendance.sheet.filterLabel')}
        placeholder={t('attendance.sheet.filterPlaceholder')}
      />
      <p role="status" className="text-sm text-muted-foreground">
        {t('attendance.sheet.count', { count: shown })}
      </p>
      {canEdit ? (
        <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap">
          <Button
            type="button"
            variant="outline"
            className={WRAP}
            disabled={!canMarkGoing}
            onClick={onMarkGoing}
          >
            {t('attendance.actions.markGoing')}
          </Button>
          <Button
            type="button"
            variant="outline"
            className={WRAP}
            disabled={!canMarkAbsent}
            onClick={onMarkAbsent}
          >
            {t('attendance.actions.markAbsent')}
          </Button>
          <Button
            type="button"
            variant="ghost"
            className={WRAP}
            disabled={!dirty}
            onClick={onDiscard}
          >
            {t('attendance.actions.discard')}
          </Button>
        </div>
      ) : null}
    </div>
  );
}
