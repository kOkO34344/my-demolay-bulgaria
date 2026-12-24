import { CheckCircle2Icon, CircleDashedIcon, SaveIcon, UploadIcon } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import {
  useForm,
  useFormState,
  useWatch,
  type FieldPath,
  type FieldErrors,
  type Resolver,
} from 'react-hook-form';
import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router';
import { toast } from 'sonner';

import { usePolicy } from '@/auth';
import { ConfirmDialog } from '@/components/common/ConfirmDialog';
import { applyServerErrors } from '@/components/common/formErrors';
import {
  FormErrorAlert,
  SelectField,
  TextareaField,
  TextField,
} from '@/components/common/FormFields';
import { InfoNotice } from '@/components/common/InfoNotice';
import { Section } from '@/components/common/Section';
import { UnsavedChangesGuard } from '@/components/common/UnsavedChangesGuard';
import { Button } from '@/components/ui/button';
import { Form } from '@/components/ui/form';
import { Spinner } from '@/components/ui/spinner';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { ValidationError, errorMessageKey, isValidationError } from '@/data/errors';
import { useCreateEvent, usePublishEvent, useSetEventImage, useUpdateEvent } from '@/data/hooks';
import {
  EVENT_CATEGORIES,
  OBLIGATORY_DAY_IDS,
  type Chapter,
  type EventView,
  type ID,
  type Locale,
} from '@/domain';
import { LIMITS } from '@/domain/schemas/common';
import { labelKeys } from '@/i18n/labels';
import { useLocalized } from '@/i18n/public';
import { paths } from '@/lib/routes';
import { cn } from '@/lib/utils';

import {
  NATIONAL_TARGET,
  addHoursToWallTime,
  NO_OBLIGATORY_DAY,
  defaultScope,
  emptyEventForm,
  eventToForm,
  firstErrorPath,
  formPath,
  localeOfPath,
  materialChange,
  toEventInput,
  validateEventForm,
  type EventFormValues,
} from '../eventForm';
import { CancelEventDialog } from './CancelEventDialog';
import { EventCapacityFields } from './EventCapacityFields';
import { EventImagePicker } from './EventImagePicker';
import { EventLocationFields, EventPlaceFields } from './EventLocationFields';
import { EventRadioField } from './EventRadioField';
import { EventScheduleFields } from './EventScheduleFields';

const LOCALES: Locale[] = ['en', 'bg'];

type Busy = 'save' | 'publish' | null;

/** `{ 'a.b': 'msg' }` as the nested error object a form resolver returns. */
function nestErrors(flat: Record<string, string>): FieldErrors<EventFormValues> {
  const root: Record<string, unknown> = {};
  for (const [path, message] of Object.entries(flat)) {
    const parts = path.split('.');
    let node = root;
    parts.forEach((part, index) => {
      if (index === parts.length - 1) node[part] = { type: 'validation', message };
      else node = (node[part] ??= {}) as Record<string, unknown>;
    });
  }
  return root;
}

/**
 * The event form (create and edit). Drafts save with a title in one language; publishing, and
 * saving a published event, need both languages and a place. Which buttons appear comes from the
 * policy for the chosen target, never from role names.
 */
export function EventEditor({
  event,
  chapters,
  defaultChapterId,
  prefill,
}: {
  event: EventView | null;
  chapters: Chapter[];
  defaultChapterId?: ID | null;
  /** Create-mode defaults (the `?day=` obligatory day). */
  prefill?: Partial<EventFormValues> | null;
}) {
  const { t } = useTranslation();
  const { text } = useLocalized();
  const navigate = useNavigate();
  const policy = usePolicy();

  const status = event?.status ?? 'draft';
  const activeChapters = useMemo(() => chapters.filter((c) => c.status === 'active'), [chapters]);
  const scopes = useMemo(
    () =>
      policy.allowedScopesFor(
        'event.create',
        activeChapters.map((c) => c.id),
      ),
    [policy, activeChapters],
  );
  const currentTarget = event
    ? event.scope === 'national' || !event.chapterId
      ? NATIONAL_TARGET
      : event.chapterId
    : null;
  const targetOptions = useMemo(() => {
    const options: Array<{ value: string; label: string }> = [];
    if (scopes.national || currentTarget === NATIONAL_TARGET) {
      options.push({ value: NATIONAL_TARGET, label: t('audience.scope.national') });
    }
    for (const chapter of activeChapters) {
      if (scopes.chapterIds.includes(chapter.id) || chapter.id === currentTarget) {
        options.push({ value: chapter.id, label: text(chapter.name) });
      }
    }
    return options;
  }, [scopes, activeChapters, currentTarget, text, t]);

  // After a failed publish attempt the live checks use the publishing rules, so the errors of the
  // missing language stay until they are fixed instead of vanishing on the next blur.
  const strict = useRef(false);
  const resolver: Resolver<EventFormValues> = (values) => {
    const errors = validateEventForm(values, status === 'published' || strict.current);
    return Object.keys(errors).length === 0
      ? { values, errors: {} }
      : { values: {}, errors: nestErrors(errors) };
  };

  const form = useForm<EventFormValues>({
    mode: 'onTouched',
    resolver,
    defaultValues: event
      ? eventToForm(event)
      : { ...emptyEventForm(defaultScope(scopes, defaultChapterId)), ...prefill },
  });
  const { isDirty, errors } = useFormState({ control: form.control });
  const values = useWatch({ control: form.control }) as EventFormValues;

  const [language, setLanguage] = useState<Locale>('en');
  const [busy, setBusy] = useState<Busy>(null);
  const [leaving, setLeaving] = useState<{ to: string; replace: boolean } | null>(null);

  const create = useCreateEvent();
  const update = useUpdateEvent();
  const publish = usePublishEvent();
  const setImage = useSetEventImage();

  // Leave through an effect so the unsaved-changes guard is already off when we navigate.
  useEffect(() => {
    if (leaving) void navigate(leaving.to, { replace: leaving.replace });
  }, [leaving, navigate]);

  // The end follows the start (plus two hours) until the user changes it.
  const autoEnd = useRef('');
  useEffect(() => {
    if (!values.startDate || !values.startTime) return;
    const next = addHoursToWallTime(values.startDate, values.startTime, 2);
    const now = `${values.endDate} ${values.endTime}`;
    if (now.trim() === '' || now === autoEnd.current) {
      autoEnd.current = `${next.date} ${next.time}`;
      form.setValue('endDate', next.date, { shouldDirty: true });
      form.setValue('endTime', next.time, { shouldDirty: true });
    }
  }, [values.startDate, values.startTime, values.endDate, values.endTime, form]);

  const target = useMemo(() => {
    const input = toEventInput(values);
    return { scope: input.scope, chapterId: input.chapterId };
  }, [values]);
  const canSaveDraft = event ? policy.canManageEvent(event) : policy.canCreateEvent(target);
  const canPublishHere = event
    ? status === 'draft' && policy.canPublishEvent(event)
    : policy.canPublishNewEvent(target);
  const canCancel = event ? policy.canCancelEvent(event) : false;

  const material = useMemo(
    () =>
      event?.status === 'published' &&
      materialChange(toEventInput(eventToForm(event)), toEventInput(values)),
    [event, values],
  );

  const focusError = (flat: Record<string, string>) => {
    const first = firstErrorPath(flat);
    if (!first) return;
    const locale = localeOfPath(first);
    if (locale) setLanguage(locale);
    // Wait for the language tab (and a closing dialog) before moving focus.
    requestAnimationFrame(() =>
      requestAnimationFrame(() => form.setFocus(first as FieldPath<EventFormValues>)),
    );
  };

  const showErrors = (caught: unknown) => {
    if (isValidationError(caught)) {
      const mapped: Record<string, string> = {};
      for (const [path, message] of Object.entries(caught.fieldErrors)) {
        mapped[path === '_form' ? path : formPath(path)] = message;
      }
      applyServerErrors(form, new ValidationError(mapped, caught.formErrorKey));
      focusError(mapped);
      return;
    }
    const { key, params } = errorMessageKey(caught);
    form.setError('root', { type: 'server', message: t(key, params) });
  };

  /** Client check: the field errors for saving (and, when `ready`, for publishing). */
  const check = (ready: boolean): boolean => {
    strict.current = ready;
    form.clearErrors();
    const flat = validateEventForm(form.getValues(), ready || status === 'published');
    if (Object.keys(flat).length === 0) return true;
    for (const [path, message] of Object.entries(flat)) {
      form.setError(path as FieldPath<EventFormValues>, { type: 'validation', message });
    }
    focusError(flat);
    return false;
  };

  /**
   * Saves the text (create or update), then the image. Returns the stored event, or null when the
   * text could not be saved. `imageFailed` says the text was saved but the image step was not.
   */
  const persist = async (
    publishNew: boolean,
  ): Promise<{ saved: EventView; imageFailed: boolean } | null> => {
    const current = form.getValues();
    const input = toEventInput(current);
    let saved: EventView;
    try {
      saved = event
        ? await update.mutateAsync({ eventId: event.id, input })
        : await create.mutateAsync({ ...input, publish: publishNew });
    } catch (caught) {
      showErrors(caught);
      return null;
    }
    let imageFailed = false;
    if (current.image !== (event?.imageUrl ?? null)) {
      try {
        saved = await setImage.mutateAsync({
          eventId: saved.id,
          image: current.image ? { src: current.image } : null,
        });
      } catch (caught) {
        imageFailed = true;
        const { key, params } = errorMessageKey(caught);
        form.setError('root', {
          type: 'server',
          message: `${t('eventEditor.errors.imageStep')} ${t(key, params)}`,
        });
        toast.error(t('eventEditor.errors.imageStep'));
      }
    }
    return { saved, imageFailed };
  };

  /** Where a freshly created draft goes: the editor when allowed, else the detail or the list. */
  const afterCreate = (saved: EventView) => {
    if (policy.canManageEvent(saved) && policy.canAccessRoute('eventEdit')) {
      setLeaving({ to: paths.eventEdit(saved.id), replace: true });
    } else if (policy.canViewEvent(saved)) {
      setLeaving({ to: paths.eventDetail(saved.id), replace: true });
    } else {
      setLeaving({ to: paths.events(), replace: true });
    }
  };

  const onSave = async () => {
    if (!check(false)) return;
    setBusy('save');
    try {
      const result = await persist(false);
      if (!result) return;
      const { saved, imageFailed } = result;
      if (!event) {
        toast.success(
          policy.canPublishNewEvent({ scope: saved.scope, chapterId: saved.chapterId })
            ? t('eventEditor.toasts.draftSaved')
            : t('eventEditor.toasts.draftSavedNeedsApproval'),
        );
        form.reset(eventToForm(saved));
        afterCreate(saved);
        return;
      }
      if (!imageFailed) {
        toast.success(t('eventEditor.toasts.saved'));
        form.reset(eventToForm(saved));
      }
    } finally {
      setBusy(null);
    }
  };

  const onPublish = async () => {
    if (!check(true)) return;
    setBusy('publish');
    try {
      const result = await persist(true);
      if (!result) return;
      let { saved } = result;
      if (result.imageFailed && !event) {
        // The event exists now; continue in the editor so the image can be tried again.
        afterCreate(saved);
        return;
      }
      if (saved.status === 'draft') {
        try {
          saved = await publish.mutateAsync(saved.id);
        } catch (caught) {
          showErrors(caught);
          return;
        }
      }
      toast.success(t('eventEditor.toasts.published'));
      form.reset(eventToForm(saved));
      // Navigate now, not through `leaving`: the new status changes this editor's key, so the
      // editor is replaced as soon as the stored event arrives and a state change would be lost.
      // The guard is off while `busy` is set.
      void navigate(paths.eventDetail(saved.id));
    } finally {
      setBusy(null);
    }
  };

  const hasErrors = (locale: Locale) =>
    !!errors.translations?.[locale] ||
    !!errors.locationName?.[locale] ||
    !!errors.locationAddress?.[locale];
  const isComplete = (locale: Locale) => {
    const v = values.translations[locale];
    return (
      v.title.trim() !== '' &&
      v.summary.trim() !== '' &&
      v.description.trim() !== '' &&
      (values.online || values.locationName[locale].trim() !== '')
    );
  };
  const working = busy !== null;
  const goingCount = event ? event.totals.going : null;
  const singleTarget = targetOptions.length <= 1;

  return (
    <Form {...form}>
      <form
        noValidate
        onSubmit={(submitEvent) => {
          submitEvent.preventDefault();
          // Submits from a confirmation dialog bubble through the React tree: not a save.
          if (submitEvent.target !== submitEvent.currentTarget) return;
          if (canSaveDraft) void onSave();
        }}
        className="flex flex-col gap-8 [&_button]:scroll-mb-28 [&_input]:scroll-mb-28 [&_textarea]:scroll-mb-28"
      >
        <UnsavedChangesGuard when={isDirty && !working && !leaving} />
        <FormErrorAlert message={errors.root?.message} />
        {material ? (
          <InfoNotice tone="warning">{t('eventEditor.materialChange')}</InfoNotice>
        ) : null}

        <Section title={t('eventEditor.sections.content')} headingLevel={2}>
          <p className="text-sm text-muted-foreground">{t('eventEditor.contentHint')}</p>
          <Tabs value={language} onValueChange={(value) => setLanguage(value as Locale)}>
            <TabsList
              aria-label={t('eventEditor.languages.label')}
              className="h-auto! max-w-full flex-wrap justify-start"
            >
              {LOCALES.map((locale) => {
                const complete = isComplete(locale) && !hasErrors(locale);
                const Icon = complete ? CheckCircle2Icon : CircleDashedIcon;
                const state = event?.translationStatus[locale];
                return (
                  <TabsTrigger
                    key={locale}
                    value={locale}
                    className="h-auto! min-h-8 min-w-0 flex-wrap gap-x-1.5 whitespace-normal"
                  >
                    <Icon
                      aria-hidden="true"
                      className={cn(
                        'size-4',
                        complete ? 'text-success' : hasErrors(locale) && 'text-destructive',
                      )}
                    />
                    {t(`languages.${locale}`)}
                    <span className="sr-only">
                      {' '}
                      (
                      {complete
                        ? t('eventEditor.languages.complete')
                        : t('eventEditor.languages.incomplete')}
                      )
                    </span>
                    {state ? (
                      <span className="text-xs font-normal text-muted-foreground">
                        {t(labelKeys.translationState(state))}
                      </span>
                    ) : null}
                  </TabsTrigger>
                );
              })}
            </TabsList>
            {LOCALES.map((locale) => (
              <TabsContent key={locale} value={locale} className="flex flex-col gap-4 pt-2">
                <TextField
                  control={form.control}
                  name={`translations.${locale}.title`}
                  label={t('common.labels.title')}
                  required
                  inputProps={{ lang: locale, maxLength: LIMITS.title }}
                />
                <TextareaField
                  control={form.control}
                  name={`translations.${locale}.summary`}
                  label={t('common.labels.summary')}
                  description={t('eventEditor.fields.summaryHint')}
                  rows={2}
                  maxLength={LIMITS.summary}
                />
                <TextareaField
                  control={form.control}
                  name={`translations.${locale}.description`}
                  label={t('common.labels.description')}
                  description={t('eventEditor.fields.descriptionHint')}
                  rows={8}
                  maxLength={LIMITS.body}
                />
                <EventPlaceFields control={form.control} locale={locale} />
              </TabsContent>
            ))}
          </Tabs>
        </Section>

        <Section title={t('eventEditor.sections.when')} headingLevel={2}>
          <EventScheduleFields control={form.control} />
        </Section>

        <Section title={t('eventEditor.sections.where')} headingLevel={2}>
          <EventLocationFields control={form.control} />
        </Section>

        <Section title={t('eventEditor.sections.details')} headingLevel={2}>
          <div className="flex flex-col gap-5">
            {singleTarget ? (
              <p className="text-sm">
                <span className="font-medium">{t('common.labels.scope')}: </span>
                {targetOptions[0]?.label ?? ''}
              </p>
            ) : (
              <SelectField
                control={form.control}
                name="target"
                label={t('eventEditor.fields.target')}
                required
                options={targetOptions}
              />
            )}
            <SelectField
              control={form.control}
              name="category"
              label={t('common.labels.category')}
              required
              options={EVENT_CATEGORIES.map((value) => ({
                value,
                label: t(labelKeys.eventCategory(value)),
              }))}
            />
            <SelectField
              control={form.control}
              name="obligatoryDay"
              label={t('eventEditor.fields.obligatoryDay')}
              description={t('eventEditor.fields.obligatoryDayHint')}
              optional
              options={[
                { value: NO_OBLIGATORY_DAY, label: t('eventEditor.fields.obligatoryDayNone') },
                ...OBLIGATORY_DAY_IDS.map((id) => ({
                  value: id,
                  label: t(labelKeys.obligatoryDay(id)),
                })),
              ]}
            />
            <EventCapacityFields control={form.control} going={goingCount} />
            <EventRadioField
              control={form.control}
              name="participantVisibility"
              legend={t('eventEditor.visibility.legend')}
              description={t('eventEditor.visibility.hint')}
              options={[
                { value: 'members', label: t('eventEditor.visibility.members') },
                { value: 'organizers', label: t('eventEditor.visibility.organizers') },
              ]}
            />
          </div>
        </Section>

        <Section title={t('eventEditor.sections.image')} headingLevel={2}>
          <EventImagePicker
            value={values.image}
            onChange={(src) => form.setValue('image', src, { shouldDirty: true })}
          />
        </Section>

        {!event && !canPublishHere && canSaveDraft ? (
          <InfoNotice tone="info">{t('eventEditor.needsApproval')}</InfoNotice>
        ) : null}

        <div
          role="group"
          aria-label={t('common.labels.actions')}
          className="sticky bottom-[calc(3.5625rem+env(safe-area-inset-bottom))] z-10 -mx-4 flex flex-wrap items-center gap-2 border-t bg-background/95 px-4 py-3 backdrop-blur supports-[backdrop-filter]:bg-background/80 md:bottom-0 md:mx-0 md:px-0"
        >
          {canSaveDraft ? (
            <Button type="submit" variant="outline" disabled={working}>
              {busy === 'save' ? <Spinner aria-hidden="true" /> : <SaveIcon aria-hidden="true" />}
              {status === 'draft' ? t('common.actions.saveDraft') : t('common.actions.saveChanges')}
            </Button>
          ) : null}
          {canPublishHere ? (
            <ConfirmDialog
              trigger={
                <Button type="button" disabled={working}>
                  {busy === 'publish' ? (
                    <Spinner aria-hidden="true" />
                  ) : (
                    <UploadIcon aria-hidden="true" />
                  )}
                  {t('common.actions.publish')}
                </Button>
              }
              title={t('eventEditor.publishDialog.title')}
              description={t('eventEditor.publishDialog.description')}
              confirmLabel={t('common.actions.publish')}
              onConfirm={() => onPublish()}
            />
          ) : null}
          {event && canCancel ? (
            <CancelEventDialog
              eventId={event.id}
              onCancelled={() => {
                toast.success(t('eventEditor.toasts.cancelled'));
                // The cancelled status replaces this editor (its key), so leave right away.
                void navigate(paths.eventDetail(event.id));
              }}
              trigger={
                <Button type="button" variant="outline" disabled={working}>
                  {t('eventEditor.actions.cancelEvent')}
                </Button>
              }
            />
          ) : null}
        </div>
      </form>
    </Form>
  );
}
