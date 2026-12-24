import { PlusIcon, Trash2Icon } from 'lucide-react';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router';
import { toast } from 'sonner';

import { useAuth } from '@/auth';
import { ErrorState } from '@/components/common/ErrorState';
import { InfoNotice } from '@/components/common/InfoNotice';
import { FormSkeleton } from '@/components/common/LoadingSkeletons';
import { PageHeader } from '@/components/common/PageHeader';
import { PageStack, SectionCard } from '@/components/common/Section';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Button, buttonVariants } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Spinner } from '@/components/ui/spinner';
import { Textarea } from '@/components/ui/textarea';
import { errorMessageKey, isValidationError } from '@/data/errors';
import { useMyChapterQuestionnaire, useSaveChapterQuestionnaire } from '@/data/hooks';
import {
  MEETING_DAYS,
  QUESTIONNAIRE_LIMITS,
  type ChapterQuestionnaire,
  type PlannedEventAnswer,
  type QuestionnaireInput,
} from '@/domain';
import { prefillQuestionnaire } from '@/domain/rules';
import { ChoiceGroup } from '@/features/onboarding/components/ChoiceGroup';
import { useFormatters, useLocale, useLocalized } from '@/i18n/public';
import { paths } from '@/lib/routes';
import { cn } from '@/lib/utils';

import { QuestionField } from '../components/QuestionField';

const SELECT_CLASS =
  'h-9 w-full rounded-md border border-input bg-card px-3 text-base shadow-xs focus-ring pointer-coarse:h-11 md:text-sm aria-invalid:border-destructive';

const EMPTY_EVENT: PlannedEventAnswer = { date: null, title: '', place: null };

function QuestionnaireForm({ data }: { data: ChapterQuestionnaire }) {
  const { t } = useTranslation();
  const { text } = useLocalized();
  const { lang } = useLocale();
  const { dateTime } = useFormatters();
  const navigate = useNavigate();
  const { member } = useAuth();
  const save = useSaveChapterQuestionnaire();
  const isParent = member?.memberType === 'parent';
  const [values, setValues] = useState<QuestionnaireInput>(() =>
    prefillQuestionnaire(data.answers, data.chapter, lang),
  );
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState<string | null>(null);
  const chapterName = data.chapter ? text(data.chapter.name) : '';

  const set = <K extends keyof QuestionnaireInput>(key: K, value: QuestionnaireInput[K]) => {
    setValues((previous) => ({ ...previous, [key]: value }));
    setErrors((previous) => {
      if (!(key in previous)) return previous;
      const { [key]: _removed, ...rest } = previous;
      return rest;
    });
  };
  const setEvent = (index: number, patch: Partial<PlannedEventAnswer>) =>
    set(
      'plannedEvents',
      values.plannedEvents.map((row, i) => (i === index ? { ...row, ...patch } : row)),
    );

  const submit = async () => {
    setFormError(null);
    try {
      await save.mutateAsync(values);
      toast.success(t('chapterQuestionnaire.saved'));
      void navigate(paths.home());
    } catch (caught) {
      if (isValidationError(caught) && Object.keys(caught.fieldErrors).length > 0) {
        setErrors(caught.fieldErrors);
        return;
      }
      const { key, params } = errorMessageKey(caught);
      setFormError(t(key, params));
    }
  };

  const limits = QUESTIONNAIRE_LIMITS;
  const schedule = data.chapter?.schedule ? text(data.chapter.schedule) : '';

  return (
    <form
      noValidate
      className="flex max-w-3xl flex-col gap-6"
      onSubmit={(event) => {
        event.preventDefault();
        void submit();
      }}
    >
      <InfoNotice>
        {t(isParent ? 'chapterQuestionnaire.introParent' : 'chapterQuestionnaire.intro', {
          chapter: chapterName,
        })}
      </InfoNotice>
      {formError ? (
        <Alert variant="destructive">
          <AlertDescription>{formError}</AlertDescription>
        </Alert>
      ) : null}

      <SectionCard title={t('chapterQuestionnaire.details.title')}>
        <div className="flex flex-col gap-5">
          <div className="grid gap-5 sm:grid-cols-2">
            <QuestionField
              label={t('chapterQuestionnaire.details.day')}
              hint={schedule ? t('chapterQuestionnaire.details.dayHint', { schedule }) : undefined}
              error={errors.meetingDay}
            >
              {(props) => (
                <select
                  {...props}
                  className={SELECT_CLASS}
                  value={values.meetingDay ?? ''}
                  onChange={(event) =>
                    set(
                      'meetingDay',
                      MEETING_DAYS.find((day) => day === event.target.value) ?? null,
                    )
                  }
                >
                  <option value="">{t('chapterQuestionnaire.noAnswer')}</option>
                  {MEETING_DAYS.map((day) => (
                    <option key={day} value={day}>
                      {t(`chapterQuestionnaire.days.${day}`)}
                    </option>
                  ))}
                </select>
              )}
            </QuestionField>
            <QuestionField
              label={t('chapterQuestionnaire.details.time')}
              error={errors.meetingTime}
            >
              {(props) => (
                <Input
                  {...props}
                  type="time"
                  value={values.meetingTime ?? ''}
                  onChange={(event) => set('meetingTime', event.target.value || null)}
                />
              )}
            </QuestionField>
          </div>
          <QuestionField
            label={t('chapterQuestionnaire.details.place')}
            error={errors.meetingPlace}
          >
            {(props) => (
              <Input
                {...props}
                value={values.meetingPlace ?? ''}
                maxLength={limits.meetingPlace}
                onChange={(event) => set('meetingPlace', event.target.value || null)}
              />
            )}
          </QuestionField>
          <QuestionField
            label={t('chapterQuestionnaire.details.address')}
            error={errors.meetingAddress}
          >
            {(props) => (
              <Input
                {...props}
                value={values.meetingAddress ?? ''}
                maxLength={limits.meetingAddress}
                onChange={(event) => set('meetingAddress', event.target.value || null)}
              />
            )}
          </QuestionField>
          <QuestionField
            label={t('chapterQuestionnaire.details.description')}
            hint={t('chapterQuestionnaire.details.descriptionHint')}
            error={errors.description}
          >
            {(props) => (
              <Textarea
                {...props}
                rows={4}
                value={values.description ?? ''}
                maxLength={limits.description}
                onChange={(event) => set('description', event.target.value || null)}
              />
            )}
          </QuestionField>
          <div className="grid gap-5 sm:grid-cols-2">
            <QuestionField
              label={t('chapterQuestionnaire.details.year')}
              error={errors.foundedYear}
            >
              {(props) => (
                <Input
                  {...props}
                  type="number"
                  inputMode="numeric"
                  min={limits.firstYear}
                  value={values.foundedYear ?? ''}
                  onChange={(event) =>
                    set('foundedYear', event.target.value ? Number(event.target.value) : null)
                  }
                />
              )}
            </QuestionField>
            <QuestionField
              label={t('chapterQuestionnaire.details.email')}
              hint={t('chapterQuestionnaire.details.emailHint')}
              error={errors.contactEmail}
            >
              {(props) => (
                <Input
                  {...props}
                  type="email"
                  autoComplete="off"
                  value={values.contactEmail ?? ''}
                  maxLength={limits.contactEmail}
                  onChange={(event) => set('contactEmail', event.target.value || null)}
                />
              )}
            </QuestionField>
          </div>
        </div>
      </SectionCard>

      <SectionCard title={t('chapterQuestionnaire.events.title')}>
        <div className="flex flex-col gap-6">
          <fieldset
            aria-describedby={errors.plannedEvents ? 'cq-planned-error' : undefined}
            className="flex flex-col gap-3"
          >
            <legend className="mb-1 text-base font-semibold">
              {t('chapterQuestionnaire.events.planned')}
            </legend>
            <p className="text-sm text-muted-foreground">
              {t('chapterQuestionnaire.events.plannedHint', { count: limits.plannedEvents })}
            </p>
            {values.plannedEvents.map((row, index) => (
              <div
                key={index}
                role="group"
                aria-label={t('chapterQuestionnaire.events.row', { number: index + 1 })}
                className="grid gap-3 rounded-lg border bg-card p-3 sm:grid-cols-[10rem_1fr_1fr_auto] sm:items-end"
              >
                <QuestionField label={t('chapterQuestionnaire.events.date')}>
                  {(props) => (
                    <Input
                      {...props}
                      type="date"
                      value={row.date ?? ''}
                      onChange={(event) => setEvent(index, { date: event.target.value || null })}
                    />
                  )}
                </QuestionField>
                <QuestionField label={t('chapterQuestionnaire.events.eventTitle')}>
                  {(props) => (
                    <Input
                      {...props}
                      value={row.title}
                      maxLength={limits.eventTitle}
                      onChange={(event) => setEvent(index, { title: event.target.value })}
                    />
                  )}
                </QuestionField>
                <QuestionField label={t('chapterQuestionnaire.events.eventPlace')}>
                  {(props) => (
                    <Input
                      {...props}
                      value={row.place ?? ''}
                      maxLength={limits.eventPlace}
                      onChange={(event) => setEvent(index, { place: event.target.value || null })}
                    />
                  )}
                </QuestionField>
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  aria-label={t('chapterQuestionnaire.events.remove', { number: index + 1 })}
                  onClick={() =>
                    set(
                      'plannedEvents',
                      values.plannedEvents.filter((_, i) => i !== index),
                    )
                  }
                >
                  <Trash2Icon aria-hidden="true" />
                </Button>
              </div>
            ))}
            {errors.plannedEvents ? (
              <p
                id="cq-planned-error"
                role="alert"
                className="text-sm font-medium text-destructive"
              >
                {t(errors.plannedEvents.split('|')[0] ?? 'validation.invalid')}
              </p>
            ) : null}
            <div>
              <Button
                type="button"
                variant="outline"
                disabled={values.plannedEvents.length >= limits.plannedEvents}
                onClick={() => set('plannedEvents', [...values.plannedEvents, { ...EMPTY_EVENT }])}
              >
                <PlusIcon aria-hidden="true" />
                {t('chapterQuestionnaire.events.add')}
              </Button>
            </div>
          </fieldset>

          {data.upcomingEvents.length > 0 ? (
            <ChoiceGroup
              id="cq-wrong-events"
              legend={t('chapterQuestionnaire.events.wrong')}
              hint={t('chapterQuestionnaire.events.wrongHint')}
              options={data.upcomingEvents.map((event) => ({
                value: event.id,
                label: `${text(event.title)} · ${dateTime(event.startsAt)}`,
              }))}
              value={values.wrongEventIds}
              onChange={(ids) => set('wrongEventIds', ids)}
              error={errors.wrongEventIds ? t('validation.invalid') : undefined}
            />
          ) : (
            <p className="text-sm text-muted-foreground">
              {t('chapterQuestionnaire.events.noUpcoming')}
            </p>
          )}
          <QuestionField label={t('chapterQuestionnaire.events.note')} error={errors.eventsNote}>
            {(props) => (
              <Textarea
                {...props}
                rows={3}
                value={values.eventsNote ?? ''}
                maxLength={limits.eventsNote}
                onChange={(event) => set('eventsNote', event.target.value || null)}
              />
            )}
          </QuestionField>
        </div>
      </SectionCard>

      <SectionCard title={t('chapterQuestionnaire.general.title')}>
        <div className="flex flex-col gap-5">
          <QuestionField
            label={t('chapterQuestionnaire.general.missing')}
            error={errors.generalNote}
          >
            {(props) => (
              <Textarea
                {...props}
                rows={4}
                value={values.generalNote ?? ''}
                maxLength={limits.generalNote}
                onChange={(event) => set('generalNote', event.target.value || null)}
              />
            )}
          </QuestionField>
          <fieldset className="flex flex-col gap-2">
            <legend className="mb-1 text-base font-semibold">
              {t('chapterQuestionnaire.general.contact')}
            </legend>
            <div className="flex flex-wrap gap-3">
              {([true, false] as const).map((answer) => (
                <label
                  key={String(answer)}
                  className={cn(
                    'flex min-h-11 cursor-pointer items-center gap-2 rounded-lg border bg-card px-4 py-2 focus-within:ring-2 focus-within:ring-ring',
                    values.mayContact === answer && 'border-primary bg-accent font-medium',
                  )}
                >
                  <input
                    type="radio"
                    name="cq-may-contact"
                    checked={values.mayContact === answer}
                    onChange={() => set('mayContact', answer)}
                  />
                  {t(answer ? 'common.labels.yes' : 'common.labels.no')}
                </label>
              ))}
              {values.mayContact !== null ? (
                <Button type="button" variant="ghost" onClick={() => set('mayContact', null)}>
                  {t('chapterQuestionnaire.general.clear')}
                </Button>
              ) : null}
            </div>
          </fieldset>
        </div>
      </SectionCard>

      <div className="flex flex-col-reverse gap-3 sm:flex-row sm:justify-end">
        <Button
          type="button"
          variant="outline"
          size="lg"
          onClick={() => void navigate(paths.home())}
        >
          {t('common.actions.cancel')}
        </Button>
        <Button type="submit" size="lg" disabled={save.isPending}>
          {save.isPending ? <Spinner aria-hidden="true" /> : null}
          {t('chapterQuestionnaire.save')}
        </Button>
      </div>
    </form>
  );
}

/**
 * The beta chapter questionnaire (`/chapter/questionnaire`): short, friendly, prefilled with what the
 * app already knows, every question optional. Offered to every signed-in person who belongs to a
 * chapter while the beta switch is on; the system administrator compares the answers.
 */
export default function ChapterQuestionnairePage() {
  const { t } = useTranslation();
  const { member } = useAuth();
  const query = useMyChapterQuestionnaire();
  const isParent = member?.memberType === 'parent';

  return (
    <>
      <PageHeader
        title={t(isParent ? 'chapterQuestionnaire.titleParent' : 'chapterQuestionnaire.title')}
        documentTitle={t('chapterQuestionnaire.documentTitle')}
        description={t('chapterQuestionnaire.description')}
      />
      <PageStack>
        {query.isPending ? (
          <FormSkeleton />
        ) : query.isError ? (
          <ErrorState
            error={query.error}
            onRetry={() => void query.refetch()}
            isRetrying={query.isRefetching}
          />
        ) : !query.data.enabled || !query.data.chapterId ? (
          <div className="flex flex-col items-start gap-4">
            <InfoNotice>{t('chapterQuestionnaire.unavailable')}</InfoNotice>
            <a href={paths.home()} className={buttonVariants({ variant: 'outline' })}>
              {t('chapterQuestionnaire.backHome')}
            </a>
          </div>
        ) : (
          <QuestionnaireForm data={query.data} />
        )}
      </PageStack>
    </>
  );
}
