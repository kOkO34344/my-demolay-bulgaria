import { zodResolver } from '@hookform/resolvers/zod';
import { useState } from 'react';
import { useForm, useFormState, useWatch, type Resolver } from 'react-hook-form';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';

import { applyServerErrors } from '@/components/common/formErrors';
import {
  FormErrorAlert,
  SelectField,
  TextareaField,
  TextField,
} from '@/components/common/FormFields';
import { ErrorState } from '@/components/common/ErrorState';
import { FormSkeleton } from '@/components/common/LoadingSkeletons';
import { ResponsiveDialog } from '@/components/common/ResponsiveDialog';
import { UnsavedChangesGuard } from '@/components/common/UnsavedChangesGuard';
import { Button } from '@/components/ui/button';
import { Form } from '@/components/ui/form';
import { Spinner } from '@/components/ui/spinner';
import { errorMessageKey, isConflict } from '@/data/errors';
import { useChapter, useCreateChapter, useUpdateChapter } from '@/data/hooks';
import { CHAPTER_STATUSES, type Chapter, type ID, type Locale } from '@/domain';
import { chapterInputSchema } from '@/domain/schemas';
import { LIMITS } from '@/domain/schemas/common';
import { useLocalized } from '@/i18n/public';

import {
  CHAPTER_DESCRIPTION_MAX,
  SLUG_MAX,
  chapterToForm,
  emptyChapterForm,
  suggestSlug,
  toChapterInput,
  type ChapterFormValues,
} from './chapterForm';

const FORM_ID = 'chapter-form';
const LOCALES: Locale[] = ['en', 'bg'];

/** Validates what the repository would receive (trimmed text, empty optional values as null). */
const inputResolver = zodResolver(chapterInputSchema);
const chapterResolver = ((values: ChapterFormValues, context: unknown, options: unknown) =>
  inputResolver(
    toChapterInput(values),
    context,
    options as never,
  )) as unknown as Resolver<ChapterFormValues>;

export interface ChapterFormDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** The chapter to edit, or null to create one. */
  chapterId: ID | null;
}

/** The element that has focus, unless that is only `<body>`. */
function focusedElement(): HTMLElement | null {
  const active = document.activeElement;
  return active instanceof HTMLElement && active !== document.body ? active : null;
}

/** Create or edit a chapter. The form is mounted only while open (and loaded), so it starts fresh. */
export function ChapterFormDialog({ open, onOpenChange, chapterId }: ChapterFormDialogProps) {
  // The page keys this component per form, so it mounts as the form opens and this is the opener
  // (the "Edit" or "New chapter" button). The loaded form replaces the loading dialog after the
  // loader took focus with it, so the form returns focus here explicitly.
  const [opener] = useState(focusedElement);
  if (!open) return null;
  return chapterId === null ? (
    <ChapterFormBody onOpenChange={onOpenChange} chapter={null} returnFocusTo={opener} />
  ) : (
    <EditLoader onOpenChange={onOpenChange} chapterId={chapterId} returnFocusTo={opener} />
  );
}

function EditLoader({
  onOpenChange,
  chapterId,
  returnFocusTo,
}: {
  onOpenChange: (open: boolean) => void;
  chapterId: ID;
  returnFocusTo: HTMLElement | null;
}) {
  const { t } = useTranslation();
  const query = useChapter(chapterId);
  if (query.data)
    return (
      <ChapterFormBody
        onOpenChange={onOpenChange}
        chapter={query.data}
        returnFocusTo={returnFocusTo}
      />
    );
  return (
    <ResponsiveDialog
      open
      onOpenChange={onOpenChange}
      size="lg"
      title={t('adminChapters.form.editTitle')}
      returnFocusTo={returnFocusTo}
      footer={
        <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
          {t('common.actions.close')}
        </Button>
      }
    >
      {query.isError ? (
        <ErrorState
          error={query.error}
          onRetry={() => void query.refetch()}
          isRetrying={query.isRefetching}
          variant="section"
        />
      ) : (
        <FormSkeleton />
      )}
    </ResponsiveDialog>
  );
}

function ChapterFormBody({
  onOpenChange,
  chapter,
  returnFocusTo,
}: {
  onOpenChange: (open: boolean) => void;
  chapter: Chapter | null;
  returnFocusTo: HTMLElement | null;
}) {
  const { t } = useTranslation();
  const { text } = useLocalized();
  const create = useCreateChapter();
  const update = useUpdateChapter();

  const [defaultValues] = useState(() => (chapter ? chapterToForm(chapter) : emptyChapterForm()));
  const form = useForm<ChapterFormValues>({ resolver: chapterResolver, defaultValues });
  const { isDirty, errors, isSubmitting } = useFormState({ control: form.control });
  const imageUrl = useWatch({ control: form.control, name: 'imageUrl' });
  const nameEn = useWatch({ control: form.control, name: 'name.en' });

  const submit = form.handleSubmit(async () => {
    const input = toChapterInput(form.getValues());
    try {
      if (chapter) await update.mutateAsync({ chapterId: chapter.id, input });
      else await create.mutateAsync(input);
      toast.success(t(chapter ? 'adminChapters.toasts.updated' : 'adminChapters.toasts.created'));
      form.reset(form.getValues());
      onOpenChange(false);
    } catch (caught) {
      if (applyServerErrors(form, caught)) return;
      if (isConflict(caught) && caught.reasonKey === 'dbCore.errors.slugTaken') {
        // A taken web address belongs to the slug field, not to the form as a whole.
        form.setError('slug', { type: 'server', message: caught.reasonKey });
        form.setFocus('slug');
        return;
      }
      const { key, params } = errorMessageKey(caught);
      form.setError('root', { type: 'server', message: t(key, params) });
    }
  });

  const title = chapter ? t('adminChapters.form.editTitle') : t('adminChapters.form.createTitle');
  const imageName = chapter ? text(chapter.name) : '';

  return (
    <ResponsiveDialog
      open
      onOpenChange={onOpenChange}
      size="lg"
      title={title}
      returnFocusTo={returnFocusTo}
      description={t('adminChapters.form.description')}
      footer={
        <>
          <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
            {t('adminChapters.form.cancel')}
          </Button>
          <Button type="submit" form={FORM_ID} disabled={isSubmitting}>
            {isSubmitting ? <Spinner aria-hidden="true" /> : null}
            {isSubmitting
              ? t('adminChapters.form.saving')
              : t(chapter ? 'adminChapters.form.save' : 'adminChapters.form.create')}
          </Button>
        </>
      }
    >
      <Form {...form}>
        <form
          id={FORM_ID}
          noValidate
          onSubmit={(event) => {
            event.preventDefault();
            void submit();
          }}
          className="flex scroll-pb-32 flex-col gap-4"
        >
          <UnsavedChangesGuard when={isDirty && !isSubmitting} />
          <FormErrorAlert message={errors.root?.message} />

          <div className="flex flex-col gap-2">
            <TextField
              control={form.control}
              name="slug"
              label={t('adminChapters.form.slug')}
              description={t('adminChapters.form.slugHint')}
              required
              inputProps={{
                maxLength: SLUG_MAX,
                autoComplete: 'off',
                autoCapitalize: 'none',
                spellCheck: false,
              }}
            />
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="self-start"
              onClick={() =>
                form.setValue('slug', suggestSlug(nameEn ?? ''), {
                  shouldDirty: true,
                  shouldValidate: form.formState.isSubmitted,
                })
              }
            >
              {t('adminChapters.form.suggestSlug')}
            </Button>
          </div>

          {LOCALES.map((locale) => (
            <fieldset key={locale} className="flex flex-col gap-3 rounded-md border p-3">
              <legend className="px-1 text-sm font-semibold">
                {t(locale === 'en' ? 'adminChapters.form.english' : 'adminChapters.form.bulgarian')}
              </legend>
              <TextField
                control={form.control}
                name={`name.${locale}`}
                label={t('adminChapters.form.name')}
                required
                inputProps={{ lang: locale, maxLength: LIMITS.name }}
              />
              <TextField
                control={form.control}
                name={`city.${locale}`}
                label={t('adminChapters.form.city')}
                required
                inputProps={{ lang: locale, maxLength: LIMITS.city }}
              />
              <TextareaField
                control={form.control}
                name={`description.${locale}`}
                label={t('adminChapters.form.descriptionField')}
                rows={3}
                maxLength={CHAPTER_DESCRIPTION_MAX}
                optional
              />
              <TextField
                control={form.control}
                name={`meeting.schedule.${locale}`}
                label={t('adminChapters.form.schedule')}
                required
                inputProps={{ lang: locale, maxLength: LIMITS.meetingText }}
              />
              <TextField
                control={form.control}
                name={`meeting.venue.${locale}`}
                label={t('adminChapters.form.venue')}
                required
                inputProps={{ lang: locale, maxLength: LIMITS.meetingText }}
              />
              <TextField
                control={form.control}
                name={`meeting.address.${locale}`}
                label={t('adminChapters.form.address')}
                optional
                inputProps={{ lang: locale, maxLength: LIMITS.address }}
              />
              <TextareaField
                control={form.control}
                name={`meeting.notes.${locale}`}
                label={t('adminChapters.form.notes')}
                rows={2}
                maxLength={LIMITS.notes}
                optional
              />
            </fieldset>
          ))}

          <div className="grid gap-4 sm:grid-cols-2">
            <TextField
              control={form.control}
              name="foundedAt"
              label={t('adminChapters.form.foundedAt')}
              optional
              inputProps={{ type: 'date' }}
            />
            <SelectField
              control={form.control}
              name="status"
              label={t('adminChapters.form.status')}
              required
              options={CHAPTER_STATUSES.map((value) => ({
                value,
                label: t(
                  value === 'active'
                    ? 'adminChapters.form.statusActive'
                    : 'adminChapters.form.statusInactive',
                ),
              }))}
            />
          </div>

          <div className="flex flex-col gap-2">
            <p className="text-sm font-medium">{t('adminChapters.form.image')}</p>
            {imageUrl ? (
              <img
                src={imageUrl}
                alt={t('adminChapters.form.imageAlt', { name: imageName })}
                className="h-28 w-auto max-w-full self-start rounded-md border object-cover"
              />
            ) : (
              <p className="text-sm text-muted-foreground">{t('adminChapters.form.noImage')}</p>
            )}
            <p className="text-sm text-muted-foreground">{t('adminChapters.form.imageNote')}</p>
          </div>
        </form>
      </Form>
    </ResponsiveDialog>
  );
}
