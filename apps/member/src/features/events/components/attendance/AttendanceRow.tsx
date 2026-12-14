import { useId } from 'react';
import { useTranslation } from 'react-i18next';

import { RadioGroup, RadioGroupItem } from '@/components/ui/radio-group';
import { ATTENDANCE_STATUSES, type AttendanceEntry, type AttendanceStatus } from '@/domain';
import { labelKeys } from '@/i18n/labels';
import { useLocalized } from '@/i18n/public';

/** One person: name, reply as text, and Present / Absent / Excused. No avatar, no contact data. */
export function AttendanceRow({
  entry,
  status,
  disabled,
  onChange,
}: {
  entry: AttendanceEntry;
  status: AttendanceStatus | null;
  disabled: boolean;
  onChange: (status: AttendanceStatus) => void;
}) {
  const { t } = useTranslation();
  const { text } = useLocalized();
  const name = text(entry.person.displayName);
  const baseId = useId();
  return (
    <li className="flex scroll-mb-28 flex-col gap-2 rounded-lg border bg-card p-3 sm:flex-row sm:items-center sm:justify-between">
      <div className="min-w-0">
        <p className="truncate font-bold">{name}</p>
        <p className="text-sm text-muted-foreground">
          {entry.rsvp ? t(labelKeys.rsvp(entry.rsvp)) : t('attendance.sheet.noReply')}
        </p>
      </div>
      <RadioGroup
        aria-label={t('attendance.sheet.groupLabel', { name })}
        value={status ?? ''}
        disabled={disabled}
        onValueChange={(value) => onChange(value as AttendanceStatus)}
        className="flex flex-wrap gap-2"
      >
        {ATTENDANCE_STATUSES.map((option) => {
          const id = `${baseId}-${option}`;
          return (
            <label
              key={option}
              htmlFor={id}
              className="flex min-h-11 min-w-11 cursor-pointer items-center gap-2 rounded-md border px-3 text-sm has-[:disabled]:cursor-not-allowed has-[[data-state=checked]]:border-primary has-[[data-state=checked]]:bg-primary/10"
            >
              <RadioGroupItem id={id} value={option} className="scroll-mb-40" />
              {t(labelKeys.attendance(option))}
            </label>
          );
        })}
      </RadioGroup>
    </li>
  );
}
