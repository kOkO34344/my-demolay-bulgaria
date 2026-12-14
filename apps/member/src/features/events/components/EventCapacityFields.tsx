import { useWatch, type Control } from 'react-hook-form';
import { useTranslation } from 'react-i18next';

import { TextField } from '@/components/common/FormFields';
import { LIMITS } from '@/domain/schemas/common';

import type { EventFormValues } from '../eventForm';
import { EventRadioField } from './EventRadioField';

/** "No limit" or a limit of 1 to 10000. In edit mode a hint says how many people are going. */
export function EventCapacityFields({
  control,
  going,
}: {
  control: Control<EventFormValues>;
  /** Number of people going (edit mode), or null for a new event. */
  going: number | null;
}) {
  const { t } = useTranslation();
  const mode = useWatch({ control, name: 'capacityMode' });
  return (
    <div className="flex flex-col gap-4">
      <EventRadioField
        control={control}
        name="capacityMode"
        legend={t('eventEditor.capacity.legend')}
        options={[
          { value: 'none', label: t('eventEditor.capacity.none') },
          { value: 'limit', label: t('eventEditor.capacity.limit') },
        ]}
      />
      {mode === 'limit' ? (
        <TextField
          control={control}
          name="capacity"
          label={t('eventEditor.capacity.number')}
          description={
            going !== null ? t('eventEditor.capacity.goingHint', { count: going }) : undefined
          }
          required
          inputProps={{ type: 'number', inputMode: 'numeric', min: 1, max: LIMITS.capacity }}
        />
      ) : null}
    </div>
  );
}
