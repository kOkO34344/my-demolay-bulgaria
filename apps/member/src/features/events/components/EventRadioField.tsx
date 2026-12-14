import { useId, type ReactNode } from 'react';
import { useController, type Control, type FieldPath } from 'react-hook-form';
import { useTranslation } from 'react-i18next';

import { Label } from '@/components/ui/label';
import { RadioGroup, RadioGroupItem } from '@/components/ui/radio-group';
import { translateValidationMessage } from '@/i18n/public';

import type { EventFormValues } from '../eventForm';

export interface RadioOption {
  value: string;
  label: string;
}

/** A labelled radio group bound to a form field, with a hint and the translated error. */
export function EventRadioField({
  control,
  name,
  legend,
  description,
  options,
  disabled,
}: {
  control: Control<EventFormValues>;
  name: FieldPath<EventFormValues>;
  legend: ReactNode;
  description?: ReactNode;
  options: ReadonlyArray<RadioOption>;
  disabled?: boolean;
}) {
  const { t } = useTranslation();
  const { field, fieldState } = useController({ control, name });
  const id = useId();
  const describedBy = [description ? `${id}-hint` : null, fieldState.error ? `${id}-error` : null]
    .filter(Boolean)
    .join(' ');
  return (
    <div className="flex flex-col gap-2">
      <span id={`${id}-legend`} className="text-sm leading-snug font-medium">
        {legend}
      </span>
      <RadioGroup
        value={typeof field.value === 'string' ? field.value : ''}
        onValueChange={field.onChange}
        aria-labelledby={`${id}-legend`}
        aria-describedby={describedBy || undefined}
        aria-invalid={fieldState.error ? true : undefined}
        disabled={disabled}
        className="gap-2"
      >
        {options.map((option) => (
          <div key={option.value} className="flex items-center gap-3">
            <RadioGroupItem id={`${id}-${option.value}`} value={option.value} />
            <Label htmlFor={`${id}-${option.value}`} className="font-normal">
              {option.label}
            </Label>
          </div>
        ))}
      </RadioGroup>
      {description ? (
        <p id={`${id}-hint`} className="text-sm text-muted-foreground">
          {description}
        </p>
      ) : null}
      {fieldState.error?.message ? (
        <p id={`${id}-error`} className="text-sm font-medium text-destructive">
          {translateValidationMessage(t, fieldState.error.message)}
        </p>
      ) : null}
    </div>
  );
}
