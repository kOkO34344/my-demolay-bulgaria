import { useEffect, useRef } from 'react';
import { useWatch, type UseFormReturn } from 'react-hook-form';
import { useTranslation } from 'react-i18next';

import { SelectField } from '@/components/common/FormFields';
import { Checkbox } from '@/components/ui/checkbox';
import { FormField, FormItem, FormMessage } from '@/components/ui/form';
import { Label } from '@/components/ui/label';
import { AUDIENCE_VISIBILITIES, type AudienceScope, type ID } from '@/domain';
import { labelKeys } from '@/i18n/labels';

import type { PostFormValues } from '../postForm';

export interface ChapterChoice {
  id: ID;
  name: string;
}

/**
 * Audience: scope (only what the author may address), the chapter(s) for chapter-level scopes, and
 * who may read it. Switching scope resets the chapters to something valid for the new scope.
 */
export function AudienceFields({
  form,
  scopes,
  chapters,
  disabled = false,
}: {
  form: UseFormReturn<PostFormValues>;
  scopes: AudienceScope[];
  /** Chapters the author may address. */
  chapters: ChapterChoice[];
  disabled?: boolean;
}) {
  const { t } = useTranslation();
  const scope = useWatch({ control: form.control, name: 'audience.scope' });
  const previousScope = useRef(scope);

  useEffect(() => {
    if (previousScope.current === scope) return;
    previousScope.current = scope;
    const current = form.getValues('audience.chapterIds');
    const allowed = current.filter((id) => chapters.some((chapter) => chapter.id === id));
    const next =
      scope === 'chapter'
        ? allowed.slice(0, 1).concat(allowed.length === 0 && chapters[0] ? [chapters[0].id] : [])
        : scope === 'multi_chapter'
          ? allowed
          : [];
    form.setValue('audience.chapterIds', next, { shouldDirty: true, shouldValidate: false });
  }, [scope, chapters, form]);

  return (
    <div className="flex flex-col gap-4">
      <div className="grid gap-4 sm:grid-cols-2">
        <SelectField
          control={form.control}
          name="audience.scope"
          label={t('content.editor.audience.scope')}
          description={t(`content.editor.audience.help.${scope}`)}
          required
          disabled={disabled || scopes.length < 2}
          options={scopes.map((value) => ({
            value,
            label: t(labelKeys.audienceScope(value)),
          }))}
        />
        <SelectField
          control={form.control}
          name="audience.visibility"
          label={t('content.editor.audience.visibility')}
          required
          disabled={disabled}
          options={AUDIENCE_VISIBILITIES.map((value) => ({
            value,
            label: t(labelKeys.audienceVisibility(value)),
          }))}
        />
      </div>

      {scope === 'chapter' ? (
        <div className="flex flex-col gap-2">
          {/* A single chapter is stored as a one-element list. */}
          <SelectField
            control={form.control}
            name="audience.chapterIds.0"
            label={t('content.editor.audience.chapter')}
            required
            disabled={disabled || chapters.length < 2}
            options={chapters.map((chapter) => ({ value: chapter.id, label: chapter.name }))}
          />
          <FormField
            control={form.control}
            name="audience.chapterIds"
            render={() => (
              <FormItem>
                <FormMessage />
              </FormItem>
            )}
          />
        </div>
      ) : null}

      {scope === 'multi_chapter' ? (
        <FormField
          control={form.control}
          name="audience.chapterIds"
          render={({ field, fieldState }) => (
            <FormItem>
              <fieldset
                className="flex flex-col gap-2"
                aria-invalid={fieldState.invalid || undefined}
                aria-describedby="audience-chapters-hint"
              >
                <legend className="mb-1 text-sm font-medium">
                  {t('content.editor.audience.chapters')}
                </legend>
                <p id="audience-chapters-hint" className="text-sm text-muted-foreground">
                  {t('content.editor.audience.chaptersHint')}
                </p>
                <div className="grid gap-2 sm:grid-cols-2">
                  {chapters.map((chapter) => {
                    const checked = field.value.includes(chapter.id);
                    const id = `audience-chapter-${chapter.id}`;
                    return (
                      <div key={chapter.id} className="flex items-center gap-2">
                        <Checkbox
                          id={id}
                          checked={checked}
                          disabled={disabled}
                          onCheckedChange={(next) =>
                            field.onChange(
                              next === true
                                ? [...field.value, chapter.id]
                                : field.value.filter((value) => value !== chapter.id),
                            )
                          }
                        />
                        <Label htmlFor={id} className="font-normal">
                          {chapter.name}
                        </Label>
                      </div>
                    );
                  })}
                </div>
              </fieldset>
              <FormMessage />
            </FormItem>
          )}
        />
      ) : null}
    </div>
  );
}
