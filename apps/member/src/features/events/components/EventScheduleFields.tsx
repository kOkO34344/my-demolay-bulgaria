import type { Control } from 'react-hook-form';
import { useTranslation } from 'react-i18next';

import { TextField } from '@/components/common/FormFields';

import type { EventFormValues } from '../eventForm';

/** Start, end and optional registration deadline, each a native date and time (Sofia wall time). */
export function EventScheduleFields({ control }: { control: Control<EventFormValues> }) {
  const { t } = useTranslation();
  return (
    <div className="flex flex-col gap-4">
      <p className="text-sm text-muted-foreground">{t('eventEditor.schedule.hint')}</p>
      <div className="grid grid-cols-1 gap-4 min-[420px]:grid-cols-2">
        <TextField
          control={control}
          name="startDate"
          label={t('eventEditor.schedule.startDate')}
          required
          inputProps={{ type: 'date' }}
        />
        <TextField
          control={control}
          name="startTime"
          label={t('eventEditor.schedule.startTime')}
          required
          inputProps={{ type: 'time' }}
        />
        <TextField
          control={control}
          name="endDate"
          label={t('eventEditor.schedule.endDate')}
          required
          inputProps={{ type: 'date' }}
        />
        <TextField
          control={control}
          name="endTime"
          label={t('eventEditor.schedule.endTime')}
          required
          inputProps={{ type: 'time' }}
        />
      </div>
      <div className="flex flex-col gap-3">
        <h3 className="font-sans text-sm font-bold">{t('eventEditor.schedule.deadlineTitle')}</h3>
        <div className="grid grid-cols-1 gap-4 min-[420px]:grid-cols-2">
          <TextField
            control={control}
            name="deadlineDate"
            label={t('eventEditor.schedule.deadlineDate')}
            description={t('eventEditor.schedule.deadlineHint')}
            optional
            inputProps={{ type: 'date' }}
          />
          <TextField
            control={control}
            name="deadlineTime"
            label={t('eventEditor.schedule.deadlineTime')}
            optional
            inputProps={{ type: 'time' }}
          />
        </div>
      </div>
    </div>
  );
}
