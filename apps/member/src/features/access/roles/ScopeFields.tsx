import {
  useController,
  useWatch,
  type Control,
  type FieldValues,
  type UseFormReturn,
} from 'react-hook-form';
import { useTranslation } from 'react-i18next';

import { SelectField } from '@/components/common/FormFields';
import { Checkbox } from '@/components/ui/checkbox';
import { useChapters } from '@/data/hooks';
import type { ScopeLevel } from '@/domain';
import { translateValidationMessage, useLocalized } from '@/i18n/public';
import { labelKeys } from '@/i18n/labels';

import type { ScopeFormValues } from './rolesForm';

export interface ScopeFieldsProps<V extends FieldValues & ScopeFormValues> {
  form: UseFormReturn<V>;
  /** The scope levels the role or permission allows, narrowest first. */
  levels: ScopeLevel[];
  /** Translated label of the level field. */
  levelLabel: string;
}

/**
 * Scope level, plus one chapter (chapter level) or two or more chapters (multi-chapter level).
 * National and system scope carry no chapter.
 */
export function ScopeFields<V extends FieldValues & ScopeFormValues>({
  form,
  levels,
  levelLabel,
}: ScopeFieldsProps<V>) {
  const { t } = useTranslation();
  const { text } = useLocalized();
  const chapters = useChapters();
  const control = form.control as unknown as Control<ScopeFormValues>;
  const level = useWatch({ control: form.control, name: 'scopeLevel' as never }) as unknown as
    ScopeLevel | '';

  const chapterOptions = (chapters.data ?? []).map((c) => ({
    value: c.id,
    label: text(c.name),
  }));

  return (
    <div className="flex flex-col gap-4">
      <SelectField
        control={control}
        name="scopeLevel"
        label={levelLabel}
        required
        options={levels.map((l) => ({ value: l, label: t(labelKeys.scopeLevel(l)) }))}
      />
      {level === 'chapter' ? (
        <SelectField
          control={control}
          name="chapter"
          label={t('accessRoles.form.chapter')}
          required
          options={chapterOptions}
        />
      ) : null}
      {level === 'multi_chapter' ? (
        <ChapterChecklist control={control} options={chapterOptions} />
      ) : null}
    </div>
  );
}

function ChapterChecklist({
  control,
  options,
}: {
  control: Control<ScopeFormValues>;
  options: { value: string; label: string }[];
}) {
  const { t } = useTranslation();
  const { field, fieldState } = useController({ control, name: 'chapters' });
  const selected = field.value;
  return (
    <fieldset className="flex min-w-0 flex-col gap-2">
      <legend className="text-sm leading-none font-medium">{t('accessRoles.form.chapters')}</legend>
      <p className="text-sm text-muted-foreground">{t('accessRoles.form.chaptersHint')}</p>
      <div className="flex flex-col gap-1">
        {options.map((option) => {
          const id = `scope-chapter-${option.value}`;
          return (
            <div key={option.value} className="flex min-h-9 items-center gap-2">
              <Checkbox
                id={id}
                checked={selected.includes(option.value)}
                onCheckedChange={(checked) =>
                  field.onChange(
                    checked === true
                      ? [...selected, option.value]
                      : selected.filter((c) => c !== option.value),
                  )
                }
              />
              <label htmlFor={id} className="text-sm">
                {option.label}
              </label>
            </div>
          );
        })}
      </div>
      {fieldState.error ? (
        <p role="alert" className="text-sm font-medium text-destructive">
          {translateValidationMessage(t, fieldState.error.message)}
        </p>
      ) : null}
    </fieldset>
  );
}
