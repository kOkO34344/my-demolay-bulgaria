import { zodResolver } from '@hookform/resolvers/zod';
import { useEffect, useMemo, useRef, useState } from 'react';
import { useForm, useFormState, useWatch, type Resolver } from 'react-hook-form';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';

import { useSubject } from '@/auth';
import { applyServerErrors } from '@/components/common/formErrors';
import {
  FormErrorAlert,
  SelectField,
  TextareaField,
  TextField,
} from '@/components/common/FormFields';
import { ResponsiveDialog } from '@/components/common/ResponsiveDialog';
import { UnsavedChangesGuard } from '@/components/common/UnsavedChangesGuard';
import { Button } from '@/components/ui/button';
import { Form } from '@/components/ui/form';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Spinner } from '@/components/ui/spinner';
import { errorMessageKey, isValidationError } from '@/data/errors';
import { useChapters, useCreateResource, useUpdateResource } from '@/data/hooks';
import {
  RESOURCE_CATEGORIES,
  RESOURCE_LANGUAGES,
  RESOURCE_VISIBILITIES,
  type Locale,
  type ResourceView,
} from '@/domain';
import { canUploadResource } from '@/auth/policy';
import { LIMITS } from '@/domain/schemas/common';
import { resourceInputSchema } from '@/domain/schemas';
import { labelKeys } from '@/i18n/labels';
import { translateValidationMessage } from '@/i18n/validation';
import { useFormatters, useLocalized } from '@/i18n/public';

import {
  emptyResourceForm,
  MAX_UPLOAD_MB,
  NATIONAL_CHOICE,
  readPickedFile,
  resourceToForm,
  toResourceInput,
  type ResourceFormValues,
} from '../resourceForm';

const FORM_ID = 'resource-form';
/** The names a refusal of the picked file can arrive under (the server's is `file`). */
const FILE_FIELDS = ['file', 'fileName', 'fileSize', 'fileType'] as const;
const LOCALES: Locale[] = ['en', 'bg'];

/** Validates what the server would receive (trimmed text, the chapter as id or null). */
const inputResolver = zodResolver(resourceInputSchema);
const resourceResolver = ((values: ResourceFormValues, context: unknown, options: unknown) =>
  inputResolver(
    toResourceInput(values),
    context,
    options as never,
  )) as unknown as Resolver<ResourceFormValues>;

export interface ResourceFormDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** The resource to edit; null creates a new one. */
  resource: ResourceView | null;
}

/** Create or edit a resource's metadata. The form is mounted only while open, so it starts fresh. */
export function ResourceFormDialog({ open, onOpenChange, resource }: ResourceFormDialogProps) {
  if (!open) return null;
  return <ResourceFormBody onOpenChange={onOpenChange} resource={resource} />;
}

function ResourceFormBody({
  onOpenChange,
  resource,
}: {
  onOpenChange: (open: boolean) => void;
  resource: ResourceView | null;
}) {
  const { t } = useTranslation();
  const { text } = useLocalized();
  const fmt = useFormatters();
  const subject = useSubject();
  const chapters = useChapters();
  const create = useCreateResource();
  const update = useUpdateResource();
  const [fileError, setFileError] = useState<string | null>(null);
  // The file input is not registered with the form, so `setFocus` cannot reach it.
  const fileInputRef = useRef<HTMLInputElement>(null);
  // The picked file itself: only a Supabase backend uploads it; the demo records its details.
  const [pickedFile, setPickedFile] = useState<File | undefined>(undefined);

  // Chapters (and "National") where this reader may upload; an edited resource keeps its own.
  const chapterOptions = useMemo(() => {
    const options: Array<{ value: string; label: string }> = [];
    if (canUploadResource(subject, null) || resource?.chapterId === null) {
      options.push({ value: NATIONAL_CHOICE, label: t('resources.card.national') });
    }
    for (const chapter of chapters.data ?? []) {
      if (
        chapter.status === 'active' &&
        (canUploadResource(subject, chapter.id) || chapter.id === resource?.chapterId)
      ) {
        options.push({ value: chapter.id, label: text(chapter.name) });
      }
    }
    return options;
  }, [chapters.data, subject, resource, t, text]);

  // The defaults are taken once when the dialog opens; the chapter is settled below, once the
  // chapters have loaded.
  const [defaultValues] = useState(() =>
    resource ? resourceToForm(resource) : emptyResourceForm(null),
  );

  const form = useForm<ResourceFormValues>({
    resolver: resourceResolver,
    defaultValues,
  });
  const chapterId = useWatch({ control: form.control, name: 'chapterId' });
  const firstChoice = chapterOptions[0]?.value;
  useEffect(() => {
    // A new resource starts on the first chapter the reader may upload to (National when allowed).
    if (firstChoice && !chapterOptions.some((option) => option.value === chapterId)) {
      form.setValue('chapterId', firstChoice, { shouldDirty: false });
    }
  }, [firstChoice, chapterOptions, chapterId, form]);
  const { isDirty, errors, isSubmitting } = useFormState({ control: form.control });
  const fileName = useWatch({ control: form.control, name: 'fileName' });
  const fileSize = useWatch({ control: form.control, name: 'fileSize' });

  const submit = form.handleSubmit(async () => {
    const input = toResourceInput(form.getValues());
    try {
      if (resource) {
        await update.mutateAsync({ resourceId: resource.id, input, file: pickedFile });
      } else {
        await create.mutateAsync({ input, file: pickedFile });
      }
      toast.success(t(resource ? 'resources.toasts.updated' : 'resources.toasts.created'));
      form.reset(form.getValues());
      onOpenChange(false);
    } catch (caught) {
      if (applyServerErrors(form, caught)) {
        // A refusal of the file (type, size, name) moves focus to the file input, where its
        // message is announced (WCAG 3.3.1): `setFocus` has no ref for an unregistered input.
        if (isValidationError(caught) && FILE_FIELDS.some((name) => name in caught.fieldErrors)) {
          fileInputRef.current?.focus();
        }
        return;
      }
      const { key, params } = errorMessageKey(caught);
      form.setError('root', { type: 'server', message: t(key, params) });
    }
  });

  const onPickFile = (file: File | undefined) => {
    if (!file) return;
    // Only the name, the size and the extension are read here; the bytes go to storage on save.
    const picked = readPickedFile({ name: file.name, size: file.size });
    if (!picked.ok) {
      // A refused file changes nothing: the form keeps the file it names (an earlier pick or the
      // stored one), and that is the file a save sends.
      if (fileInputRef.current) fileInputRef.current.value = '';
      setFileError(t(`resources.errors.${picked.error}`, { max: MAX_UPLOAD_MB }));
      fileInputRef.current?.focus();
      return;
    }
    setFileError(null);
    setPickedFile(file);
    // A new file replaces a refusal of the old one (including the server's `file` error).
    form.clearErrors(FILE_FIELDS as unknown as Array<keyof ResourceFormValues>);
    form.setValue('fileName', picked.fileName, { shouldDirty: true });
    form.setValue('fileSize', picked.fileSize, { shouldDirty: true });
    form.setValue('fileType', picked.fileType, { shouldDirty: true });
  };

  // Rituals may only be set by national uploaders (the repository enforces the same rule).
  const canSetRituals = canUploadResource(subject, null);
  const categories = RESOURCE_CATEGORIES.filter(
    (value) => value !== 'rituals' || canSetRituals || resource?.category === 'rituals',
  );

  // A refusal from the server (size, type, name of the file) shows its own message; a plain
  // schema failure shows the generic one.
  const fileFieldErrors = errors as Record<string, { type?: string; message?: string } | undefined>;
  const serverFileError = FILE_FIELDS.map((name) => fileFieldErrors[name]).find(
    (error) => error?.type === 'server' && error.message,
  );
  const fileMessage =
    fileError ??
    (serverFileError?.message ? translateValidationMessage(t, serverFileError.message) : null) ??
    (errors.fileName || errors.fileSize || errors.fileType
      ? fileName
        ? t('validation.invalid')
        : t('resources.errors.fileRequired')
      : null);

  return (
    <ResponsiveDialog
      open
      onOpenChange={onOpenChange}
      size="lg"
      title={t(resource ? 'resources.form.editTitle' : 'resources.form.createTitle')}
      description={t('resources.form.description')}
      footer={
        <>
          <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
            {t('common.actions.cancel')}
          </Button>
          <Button type="submit" form={FORM_ID} disabled={isSubmitting}>
            {isSubmitting ? <Spinner aria-hidden="true" /> : null}
            {isSubmitting
              ? t('resources.form.saving')
              : t(resource ? 'resources.form.save' : 'resources.form.create')}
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

          {LOCALES.map((locale) => (
            <fieldset key={locale} className="flex flex-col gap-3 rounded-md border p-3">
              <legend className="px-1 text-sm font-semibold">
                {t(locale === 'en' ? 'resources.form.english' : 'resources.form.bulgarian')}
              </legend>
              <TextField
                control={form.control}
                name={`translations.${locale}.title`}
                label={t('resources.form.title')}
                inputProps={{ lang: locale, maxLength: LIMITS.title }}
              />
              <TextareaField
                control={form.control}
                name={`translations.${locale}.description`}
                label={t('resources.form.descriptionField')}
                rows={3}
                maxLength={LIMITS.description}
                optional
              />
            </fieldset>
          ))}

          <div className="grid gap-4 sm:grid-cols-2">
            <SelectField
              control={form.control}
              name="category"
              label={t('resources.form.category')}
              required
              options={categories.map((value) => ({
                value,
                label: t(labelKeys.resourceCategory(value)),
              }))}
            />
            <SelectField
              control={form.control}
              name="language"
              label={t('resources.form.fileLanguage')}
              required
              options={RESOURCE_LANGUAGES.map((value) => ({
                value,
                label: t(labelKeys.resourceLanguage(value)),
              }))}
            />
            <SelectField
              control={form.control}
              name="chapterId"
              label={t('resources.form.chapter')}
              required
              options={chapterOptions}
            />
            <SelectField
              control={form.control}
              name="visibility"
              label={t('resources.form.visibility')}
              required
              options={RESOURCE_VISIBILITIES.map((value) => ({
                value,
                label: t(
                  value === 'all_members'
                    ? 'resources.form.visibilityAll'
                    : 'resources.form.visibilityLeadership',
                ),
              }))}
            />
            <TextField
              control={form.control}
              name="version"
              label={t('resources.form.version')}
              description={t('resources.form.versionHint')}
              required
              inputProps={{ inputMode: 'decimal', autoComplete: 'off' }}
            />
          </div>

          <div className="flex flex-col gap-1.5">
            <Label htmlFor="resource-file">{t('resources.form.file')}</Label>
            <Input
              id="resource-file"
              ref={fileInputRef}
              type="file"
              aria-describedby={
                fileMessage ? 'resource-file-hint resource-file-error' : 'resource-file-hint'
              }
              aria-invalid={fileMessage ? true : undefined}
              onChange={(event) => onPickFile(event.target.files?.[0])}
            />
            <p id="resource-file-hint" className="text-sm text-muted-foreground">
              {fileName
                ? t('resources.form.currentFile', { fileName, size: fmt.fileSize(fileSize) })
                : t('resources.form.noFile')}{' '}
              {t('resources.form.fileHint')}
            </p>
            {fileMessage ? (
              <p
                id="resource-file-error"
                role="alert"
                className="text-sm font-medium text-destructive"
              >
                {fileMessage}
              </p>
            ) : null}
          </div>
        </form>
      </Form>
    </ResponsiveDialog>
  );
}
