import { useTranslation } from 'react-i18next';

import { InfoNotice } from '@/components/common/InfoNotice';

export type AttendanceMode = 'editable' | 'notStarted' | 'cancelled' | 'draft' | 'viewOnly';

/** Explains whether the sheet can be edited and, if not, why. */
export function AttendanceNotice({ mode }: { mode: AttendanceMode }) {
  const { t } = useTranslation();
  return (
    <InfoNotice tone={mode === 'editable' ? 'info' : 'neutral'}>
      {t(`attendance.notice.${mode}`)}
    </InfoNotice>
  );
}
