import { SaveIcon } from 'lucide-react';
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useForm, useFormState, useWatch, type FieldPath, type Resolver } from 'react-hook-form';
import { useTranslation } from 'react-i18next';

import { applyServerErrors } from '@/components/common/formErrors';
import {
  FormErrorAlert,
  SelectField,
  TextareaField,
  TextField,
} from '@/components/common/FormFields';
import { Section } from '@/components/common/Section';
import { UnsavedChangesGuard } from '@/components/common/UnsavedChangesGuard';
import { Button } from '@/components/ui/button';
import { Form } from '@/components/ui/form';
import { Spinner } from '@/components/ui/spinner';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { ValidationError, isValidationError } from '@/data/errors';
import { EVENT_CATEGORIES, type Locale } from '@/domain';
import { LIMITS } from '@/domain/schemas/common';
import { labelKeys } from '@/i18n/labels';
import { clock } from '@/lib/clock';

import { addErrorMessageKey, addEventWindow, nestErrors, validateAddForm } from '../eventAddForm';
import {
  addHoursToWallTime,
  firstErrorPath,
  formPath,
  localeOfPath,
  type EventFormValues,
} from '../eventForm';
import { EventLocationFields, EventPlaceFields } from './EventLocationFields';

const LOCALES: Locale[] = ['en', 'bg'];

/**
 * The short event form of a member (M2i.5): the text in one language or both (title, description, place), when, an
 * online link, the category. Used to add an event, to edit your own, and to complete a placeholder. No image, no
 * capacity, no scope: those stay with the managers' editor. `onSubmit` throws to show a server error under the form;
 * a `ValidationError` lands under its field.
 */
export function MemberEventForm({
  defaultValues,
  checkWindow,
  submitLabel,
  onSubmit,
  intro,
  footer,
}: {
  defaultValues: EventFormValues;
  /** Hold the start date to the window a member-added event may use (not for a placeholder, which keeps its date). */
  checkWindow: boolean;
  submitLabel: string;
  onSubmit: (values: EventFormValues) => Promise<void>;
  intro?: ReactNode;
  /** Extra buttons next to Save (cancel the event, dismiss the placeholder). */
  footer?: ReactNode;
}) {
  const { t } = useTranslation();
  const [language, setLanguage] = useState<Locale>(() =>
    defaultValues.translations.en.title === '' && defaultValues.translations.bg.title !== ''
      ? 'bg'
      : 'en',
  );
  const [busy, setBusy] = useState(false);
  const window = useMemo(() => addEventWindow(clock.now()), []);
  const checkWindowRef = useRef(checkWindow);

  const resolver: Resolver<EventFormValues> = (values) => {
    const errors = validateAddForm(values, clock.now(), { window: checkWindowRef.current });
    return Object.keys(errors).length === 0
      ? { values, errors: {} }
      : { values: {}, errors: nestErrors(errors) };
  };
  const form = useForm<EventFormValues>({ mode: 'onTouched', resolver, defaultValues });
  const { isDirty, errors } = useFormState({ control: form.control });

  // The end follows the start (plus two hours) until the person changes it.
  const autoEnd = useRef('');
  const [startDate, startTime, endDate, endTime] = useWatch({
    control: form.control,
    name: ['startDate', 'startTime', 'endDate', 'endTime'],
  });
  useEffect(() => {
    if (!startDate || !startTime) return;
    const next = addHoursToWallTime(startDate, startTime, 2);
    const now = `${endDate} ${endTime}`;
    if (now.trim() === '' || now === autoEnd.current) {
      autoEnd.current = `${next.date} ${next.time}`;
      form.setValue('endDate', next.date, { shouldDirty: true });
      form.setValue('endTime', next.time, { shouldDirty: true });
    }
  }, [startDate, startTime, endDate, endTime, form]);

  const focusFirst = (flat: Record<string, string>) => {
    const first = firstErrorPath(flat);
    if (!first) return;
    const locale = localeOfPath(first);
    if (locale) setLanguage(locale);
    requestAnimationFrame(() =>
      requestAnimationFrame(() => form.setFocus(first as FieldPath<EventFormValues>)),
    );
  };

  const submit = async () => {
    form.clearErrors();
    const flat = validateAddForm(form.getValues(), clock.now(), {
      window: checkWindowRef.current,
    });
    if (Object.keys(flat).length > 0) {
      for (const [path, message] of Object.entries(flat)) {
        form.setError(path as FieldPath<EventFormValues>, { type: 'validation', message });
      }
      focusFirst(flat);
      return;
    }
    setBusy(true);
    try {
      await onSubmit(form.getValues());
    } catch (caught) {
      if (isValidationError(caught)) {
        const mapped: Record<string, string> = {};
        for (const [path, message] of Object.entries(caught.fieldErrors)) {
          mapped[path === '_form' ? path : formPath(path)] = message;
        }
        applyServerErrors(form, new ValidationError(mapped, caught.formErrorKey));
        focusFirst(mapped);
      } else {
        const { key, params } = addErrorMessageKey(caught);
        form.setError('root', { type: 'server', message: t(key, params) });
      }
    } finally {
      setBusy(false);
    }
  };

  const hasErrors = (locale: Locale) =>
    !!errors.translations?.[locale] ||
    !!errors.locationName?.[locale] ||
    !!errors.locationAddress?.[locale];

  return (
    <Form {...form}>
      <form
        noValidate
        onSubmit={(submitEvent) => {
          submitEvent.preventDefault();
          if (submitEvent.target !== submitEvent.currentTarget) return;
          void submit();
        }}
        className="flex flex-col gap-8"
      >
        <UnsavedChangesGuard when={isDirty && !busy} />
        <FormErrorAlert message={errors.root?.message} />
        {intro}

        <Section title={t('eventsOpen.add.sections.what')} headingLevel={2}>
          <p className="text-sm text-muted-foreground">{t('eventsOpen.add.languageHint')}</p>
          <Tabs value={language} onValueChange={(value) => setLanguage(value as Locale)}>
            <TabsList
              aria-label={t('eventsOpen.form.languages')}
              className="h-auto! max-w-full flex-wrap justify-start"
            >
              {LOCALES.map((locale) => (
                <TabsTrigger key={locale} value={locale}>
                  {t(`eventsOpen.form.${locale}`)}
                  {hasErrors(locale) ? (
                    <span className="sr-only"> ({t('common.states.errorTitle')})</span>
                  ) : null}
                </TabsTrigger>
              ))}
            </TabsList>
            {LOCALES.map((locale) => (
              <TabsContent key={locale} value={locale} className="flex flex-col gap-4 pt-2">
                <TextField
                  control={form.control}
                  name={`translations.${locale}.title`}
                  label={t('eventsOpen.form.title')}
                  inputProps={{ lang: locale, maxLength: LIMITS.title }}
                />
                <TextareaField
                  control={form.control}
                  name={`translations.${locale}.description`}
                  label={t('eventsOpen.form.description')}
                  description={t('eventsOpen.form.descriptionHint')}
                  rows={5}
                  maxLength={LIMITS.body}
                />
                <EventPlaceFields control={form.control} locale={locale} />
              </TabsContent>
            ))}
          </Tabs>
        </Section>

        <Section title={t('eventsOpen.add.sections.when')} headingLevel={2}>
          <div className="grid grid-cols-1 gap-4 min-[420px]:grid-cols-2">
            <TextField
              control={form.control}
              name="startDate"
              label={t('eventEditor.schedule.startDate')}
              required
              description={
                checkWindow
                  ? t('eventsOpen.form.dateWindow', { min: window.min, max: window.max })
                  : undefined
              }
              inputProps={{
                type: 'date',
                ...(checkWindow ? { min: window.min, max: window.max } : {}),
              }}
            />
            <TextField
              control={form.control}
              name="startTime"
              label={t('eventEditor.schedule.startTime')}
              required
              inputProps={{ type: 'time' }}
            />
            <TextField
              control={form.control}
              name="endDate"
              label={t('eventEditor.schedule.endDate')}
              required
              inputProps={{ type: 'date' }}
            />
            <TextField
              control={form.control}
              name="endTime"
              label={t('eventEditor.schedule.endTime')}
              required
              inputProps={{ type: 'time' }}
            />
          </div>
        </Section>

        <Section title={t('eventsOpen.add.sections.where')} headingLevel={2}>
          <EventLocationFields control={form.control} />
        </Section>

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

        <div
          role="group"
          aria-label={t('common.labels.actions')}
          className="flex flex-wrap items-center gap-2"
        >
          <Button type="submit" disabled={busy}>
            {busy ? <Spinner aria-hidden="true" /> : <SaveIcon aria-hidden="true" />}
            {submitLabel}
          </Button>
          {footer}
        </div>
      </form>
    </Form>
  );
}
