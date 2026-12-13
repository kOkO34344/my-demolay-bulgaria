import { useWatch, type Control } from 'react-hook-form';
import { useTranslation } from 'react-i18next';

import { SwitchField, TextField } from '@/components/common/FormFields';
import { LIMITS } from '@/domain/schemas/common';
import type { Locale } from '@/domain';

import type { EventFormValues } from '../eventForm';

/** The place of one language tab: name and address. */
export function EventPlaceFields({
  control,
  locale,
}: {
  control: Control<EventFormValues>;
  locale: Locale;
}) {
  const { t } = useTranslation();
  return (
    <div className="flex flex-col gap-4">
      <TextField
        control={control}
        name={`locationName.${locale}`}
        label={t('eventEditor.location.name')}
        inputProps={{ lang: locale, maxLength: LIMITS.meetingText }}
      />
      <TextField
        control={control}
        name={`locationAddress.${locale}`}
        label={t('eventEditor.location.address')}
        optional
        inputProps={{ lang: locale, maxLength: LIMITS.address }}
      />
    </div>
  );
}

/** The online switch and, for online events, the meeting link (https only). */
export function EventLocationFields({ control }: { control: Control<EventFormValues> }) {
  const { t } = useTranslation();
  const online = useWatch({ control, name: 'online' });
  return (
    <div className="flex flex-col gap-4">
      <SwitchField
        control={control}
        name="online"
        label={t('eventEditor.location.online')}
        description={t('eventEditor.location.onlineHint')}
      />
      {online ? (
        <TextField
          control={control}
          name="url"
          label={t('eventEditor.location.url')}
          description={t('eventEditor.location.urlHint')}
          required
          inputProps={{
            type: 'url',
            inputMode: 'url',
            autoComplete: 'off',
            placeholder: 'https://',
            maxLength: LIMITS.url,
          }}
        />
      ) : null}
    </div>
  );
}
