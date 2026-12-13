import { useTranslation } from 'react-i18next';

import { EmptyState } from '@/components/common/EmptyState';
import type { AttendanceEntry, AttendanceStatus } from '@/domain';

import { effectiveStatus, type AttendanceDraft } from '../../attendanceForm';

import { AttendanceRow } from './AttendanceRow';

/** The list of people, in the repository's order, bound to the unsaved draft. */
export function AttendanceSheet({
  allEntries,
  entries,
  draft,
  disabled,
  onChange,
}: {
  allEntries: readonly AttendanceEntry[];
  entries: readonly AttendanceEntry[];
  draft: AttendanceDraft;
  disabled: boolean;
  onChange: (userId: string, status: AttendanceStatus) => void;
}) {
  const { t } = useTranslation();
  if (allEntries.length === 0) {
    return (
      <EmptyState
        title={t('attendance.sheet.emptyTitle')}
        description={t('attendance.sheet.emptyDescription')}
      />
    );
  }
  if (entries.length === 0) {
    return <p className="text-muted-foreground">{t('attendance.sheet.noMatches')}</p>;
  }
  return (
    <ul aria-label={t('attendance.sheet.label')} className="flex flex-col gap-2">
      {entries.map((entry) => (
        <AttendanceRow
          key={entry.person.id}
          entry={entry}
          status={effectiveStatus(entry, draft)}
          disabled={disabled}
          onChange={(status) => onChange(entry.person.id, status)}
        />
      ))}
    </ul>
  );
}
