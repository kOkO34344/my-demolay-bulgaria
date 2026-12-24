import { BanIcon, CircleAlertIcon } from 'lucide-react';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router';
import { toast } from 'sonner';

import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { useQueryClient } from '@tanstack/react-query';

import { useFillEventDetails } from '@/data/hooks';
import { invalidateDomains } from '@/data/hooks/utils';
import type { EventView } from '@/domain';
import { useFormatters, useLocalized } from '@/i18n/public';
import { paths } from '@/lib/routes';

import { eventToForm, type EventFormValues } from '../eventForm';
import {
  filledAtOfConflict,
  placeholderConflict,
  toFillInput,
  type PlaceholderConflict,
} from '../placeholderView';
import { DismissPlaceholderDialog } from './DismissPlaceholderDialog';
import { FilledConflictNotice } from './FilledConflictNotice';
import { MemberEventForm } from './MemberEventForm';

type Conflict =
  | { kind: 'alreadyFilled'; filledAt: string | null }
  | { kind: 'changedMeanwhile'; mine: EventFormValues };

/** What the person typed, as text, to copy from after the event changed under them. */
function YourVersion({ values }: { values: EventFormValues }) {
  const { t } = useTranslation();
  const rows: Array<[string, string]> = [
    [`${t('eventsOpen.form.title')} (${t('eventsOpen.form.en')})`, values.translations.en.title],
    [`${t('eventsOpen.form.title')} (${t('eventsOpen.form.bg')})`, values.translations.bg.title],
    [
      `${t('eventsOpen.form.description')} (${t('eventsOpen.form.en')})`,
      values.translations.en.description,
    ],
    [
      `${t('eventsOpen.form.description')} (${t('eventsOpen.form.bg')})`,
      values.translations.bg.description,
    ],
    [`${t('eventsOpen.form.placeName')} (${t('eventsOpen.form.en')})`, values.locationName.en],
    [`${t('eventsOpen.form.placeName')} (${t('eventsOpen.form.bg')})`, values.locationName.bg],
    [t('eventEditor.schedule.startDate'), `${values.startDate} ${values.startTime}`.trim()],
    [t('eventEditor.schedule.endDate'), `${values.endDate} ${values.endTime}`.trim()],
    [t('eventEditor.location.url'), values.online ? values.url : ''],
  ];
  return (
    <section
      aria-labelledby="your-version-title"
      className="rounded-lg border border-dashed bg-card p-4"
    >
      <h3 id="your-version-title" className="font-sans text-sm font-bold">
        {t('eventsOpen.conflict.yourVersion')}
      </h3>
      <p className="mb-3 text-sm text-muted-foreground">
        {t('eventsOpen.conflict.yourVersionHint')}
      </p>
      <dl className="grid gap-x-4 gap-y-2 text-sm sm:grid-cols-[minmax(0,12rem)_minmax(0,1fr)]">
        {rows
          .filter(([, value]) => value.trim() !== '')
          .map(([label, value]) => (
            <div key={label} className="contents">
              <dt className="font-medium">{label}</dt>
              <dd className="break-words whitespace-pre-wrap">{value}</dd>
            </div>
          ))}
      </dl>
    </section>
  );
}

/** The event as it stands now (after someone else completed it). */
function CurrentEvent({ event }: { event: EventView }) {
  const { t } = useTranslation();
  const { pick, text } = useLocalized();
  const { dateRange } = useFormatters();
  const content = pick(event.translations);
  return (
    <article className="flex flex-col gap-1 rounded-lg border bg-card p-4">
      <h3 lang={content.lang} className="text-lg">
        {content.value?.title}
      </h3>
      <p className="text-sm text-muted-foreground">{dateRange(event.startsAt, event.endsAt)}</p>
      {!event.location.online && text(event.location.name) ? (
        <p className="text-sm">{text(event.location.name)}</p>
      ) : null}
      <Link
        to={paths.eventDetail(event.id)}
        className="mt-1 w-fit text-sm font-bold text-primary underline-offset-4 focus-ring hover:underline"
      >
        {t('eventsOpen.conflict.viewEvent')}
      </Link>
    </article>
  );
}

/**
 * Completes a placeholder (the member form, prefilled). Save sends the revision that was read. The first save wins:
 * a later one gets the "already completed" notice with the time and no name; a stale revision reloads the event and
 * keeps what was typed in a "your version" panel. `onDone` runs after a save or a dismissal, so the page can move on.
 */
export function PlaceholderFillForm({
  event,
  onDone,
  onNext,
}: {
  event: EventView;
  /** The placeholder was completed or dismissed by this person. */
  onDone: (kind: 'filled' | 'dismissed') => void;
  /** Move on after a conflict (the next placeholder, or the list). */
  onNext: () => void;
}) {
  const { t } = useTranslation();
  const client = useQueryClient();
  const fill = useFillEventDetails();
  const [conflict, setConflict] = useState<Conflict | null>(null);
  // Set while this person's own save is in flight and after it: the event turns "filled" because of it, not someone else.
  const [mine, setMine] = useState(false);

  const save = async (values: EventFormValues) => {
    setMine(true);
    try {
      await fill.mutateAsync({
        eventId: event.id,
        input: toFillInput(values, event),
        revision: event.revision,
      });
    } catch (caught) {
      setMine(false);
      const kind: PlaceholderConflict | null = placeholderConflict(caught);
      // Either way the event moved under this person: read it (and the prompt list) again.
      if (kind) await invalidateDomains(client, ['events']);
      if (kind === 'alreadyFilled') {
        setConflict({ kind, filledAt: filledAtOfConflict(caught) });
        return;
      }
      if (kind === 'changedMeanwhile') {
        setConflict({ kind, mine: values });
        return;
      }
      throw caught;
    }
    toast.success(t('eventsOpen.fill.saved'));
    onDone('filled');
  };

  // Someone else completed it: nothing to edit any more, only how it looks now.
  if (conflict?.kind === 'alreadyFilled' || (!event.needsDetails && conflict === null && !mine)) {
    return (
      <div className="flex flex-col gap-4">
        <FilledConflictNotice
          filledAt={conflict?.kind === 'alreadyFilled' ? conflict.filledAt : null}
        />
        <CurrentEvent event={event} />
        <div>
          <Button type="button" variant="outline" onClick={onNext}>
            {t('eventsOpen.conflict.next')}
          </Button>
        </div>
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-4">
      {conflict?.kind === 'changedMeanwhile' ? (
        <>
          <Alert role="alert">
            <CircleAlertIcon aria-hidden="true" />
            <AlertTitle>{t('eventsOpen.conflict.changedTitle')}</AlertTitle>
            <AlertDescription>{t('eventsOpen.conflict.changed')}</AlertDescription>
          </Alert>
          <YourVersion values={conflict.mine} />
        </>
      ) : null}
      <MemberEventForm
        key={`${event.id}:${event.revision}`}
        defaultValues={eventToForm(event)}
        checkWindow={false}
        submitLabel={t('eventsOpen.fill.save')}
        onSubmit={save}
        intro={<p className="text-sm text-muted-foreground">{t('eventsOpen.fill.formHint')}</p>}
        footer={
          <DismissPlaceholderDialog
            eventId={event.id}
            revision={event.revision}
            onStart={() => setMine(true)}
            onFailed={() => setMine(false)}
            onDismissed={() => {
              toast.success(t('eventsOpen.fill.dismissed'));
              onDone('dismissed');
            }}
            trigger={
              <Button type="button" variant="outline">
                <BanIcon aria-hidden="true" />
                {t('eventsOpen.fill.dismiss')}
              </Button>
            }
          />
        }
      />
    </div>
  );
}
