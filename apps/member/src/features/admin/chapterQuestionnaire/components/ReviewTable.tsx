import { useTranslation } from 'react-i18next';
import { Link } from 'react-router';

import { Button } from '@/components/ui/button';
import {
  Table,
  TableBody,
  TableCaption,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import type { QuestionnaireAnswers, QuestionnaireReview } from '@/domain';
import type { ApplicableField } from '@/domain/rules';
import { useLocalized } from '@/i18n/public';
import { paths } from '@/lib/routes';

type Row = {
  key: 'schedule' | 'venue' | 'address' | 'description' | 'foundedYear' | 'contactEmail';
  /** The chapter field an Apply button writes (none for the contact email: the app has no such field). */
  apply: ApplicableField | null;
};

const ROWS: Row[] = [
  { key: 'schedule', apply: 'schedule' },
  { key: 'venue', apply: 'venue' },
  { key: 'address', apply: 'address' },
  { key: 'description', apply: 'description' },
  { key: 'foundedYear', apply: 'foundedYear' },
  { key: 'contactEmail', apply: null },
];

/**
 * The chapter details side by side: the first column is the chapter as the app has it now, then one
 * column per person who answered. Apply copies one answer into the chapter (an audited update).
 */
export function ReviewTable({
  review,
  busy,
  onApply,
}: {
  review: QuestionnaireReview;
  busy: boolean;
  onApply: (field: ApplicableField, answers: QuestionnaireAnswers, who: string) => void;
}) {
  const { t } = useTranslation();
  const { text } = useLocalized();
  const { chapter } = review;

  const current = (key: Row['key']): string => {
    switch (key) {
      case 'schedule':
        return chapter.meeting ? text(chapter.meeting.schedule) : '';
      case 'venue':
        return chapter.meeting ? text(chapter.meeting.venue) : '';
      case 'address':
        return chapter.meeting ? text(chapter.meeting.address) : '';
      case 'description':
        return text(chapter.description);
      case 'foundedYear':
        return chapter.foundedAt ? chapter.foundedAt.slice(0, 4) : '';
      case 'contactEmail':
        return '';
    }
  };

  const answered = (key: Row['key'], a: QuestionnaireAnswers): string => {
    switch (key) {
      case 'schedule':
        return a.meetingDay
          ? [t(`chapterQuestionnaire.days.${a.meetingDay}`), a.meetingTime]
              .filter(Boolean)
              .join(', ')
          : '';
      case 'venue':
        return a.meetingPlace ?? '';
      case 'address':
        return a.meetingAddress ?? '';
      case 'description':
        return a.description ?? '';
      case 'foundedYear':
        return a.foundedYear ? String(a.foundedYear) : '';
      case 'contactEmail':
        return a.contactEmail ?? '';
    }
  };

  return (
    <div className="overflow-x-auto rounded-lg border">
      <Table>
        <TableCaption className="sr-only">
          {t('chapterQuestionnaire.admin.tableCaption')}
        </TableCaption>
        <TableHeader>
          <TableRow>
            <TableHead scope="col">{t('chapterQuestionnaire.admin.question')}</TableHead>
            <TableHead scope="col">{t('chapterQuestionnaire.admin.now')}</TableHead>
            {review.answers.map((entry, index) => (
              <TableHead key={index} scope="col">
                <span className="block">{text(entry.respondent)}</span>
                <span className="block text-xs font-normal text-muted-foreground">
                  {t(`chapterQuestionnaire.admin.types.${entry.memberType}`)}
                </span>
              </TableHead>
            ))}
          </TableRow>
        </TableHeader>
        <TableBody>
          {ROWS.map((row) => {
            const label = t(`chapterQuestionnaire.admin.fields.${row.key}`);
            return (
              <TableRow key={row.key}>
                <TableHead scope="row" className="align-top whitespace-normal">
                  {label}
                </TableHead>
                <TableCell className="min-w-40 align-top whitespace-normal">
                  {row.key === 'contactEmail' ? (
                    <span className="text-muted-foreground">
                      {t('chapterQuestionnaire.admin.noField')}
                    </span>
                  ) : (
                    current(row.key) || (
                      <span className="text-muted-foreground">
                        {t('chapterQuestionnaire.admin.empty')}
                      </span>
                    )
                  )}
                </TableCell>
                {review.answers.map((entry, index) => {
                  const value = answered(row.key, entry.answers);
                  const who = text(entry.respondent);
                  return (
                    <TableCell key={index} className="min-w-40 align-top whitespace-normal">
                      {value ? (
                        <div className="flex flex-col items-start gap-2">
                          <span>{value}</span>
                          {row.apply ? (
                            <Button
                              type="button"
                              size="sm"
                              variant="outline"
                              disabled={busy}
                              aria-label={t('chapterQuestionnaire.admin.applyLabel', {
                                field: label,
                                name: who,
                              })}
                              onClick={() =>
                                onApply(row.apply as ApplicableField, entry.answers, who)
                              }
                            >
                              {t('chapterQuestionnaire.admin.apply')}
                            </Button>
                          ) : null}
                        </div>
                      ) : (
                        <span className="text-muted-foreground">
                          {t('chapterQuestionnaire.admin.empty')}
                        </span>
                      )}
                    </TableCell>
                  );
                })}
              </TableRow>
            );
          })}
        </TableBody>
      </Table>
    </div>
  );
}

/** Planned events, the events reported as wrong, and the free-text answers. */
export function ReviewOther({ review }: { review: QuestionnaireReview }) {
  const { t } = useTranslation();
  const { text } = useLocalized();
  const planned = review.answers.flatMap((entry) =>
    entry.answers.plannedEvents.map((event) => ({ event, who: text(entry.respondent) })),
  );
  const reports = review.upcomingEvents
    .map((event) => ({
      event,
      by: review.answers.filter((entry) => entry.answers.wrongEventIds.includes(event.id)),
    }))
    .filter((report) => report.by.length > 0);

  return (
    <div className="flex flex-col gap-8">
      <section aria-labelledby="cq-admin-planned" className="flex flex-col gap-3">
        <h3 id="cq-admin-planned" className="font-heading text-lg font-bold">
          {t('chapterQuestionnaire.admin.planned')}
        </h3>
        <p className="text-sm text-muted-foreground">
          {t('chapterQuestionnaire.admin.plannedHint')}
        </p>
        {planned.length === 0 ? (
          <p className="text-sm text-muted-foreground">
            {t('chapterQuestionnaire.admin.nonePlanned')}
          </p>
        ) : (
          <ul className="flex flex-col gap-2">
            {planned.map(({ event, who }, index) => (
              <li
                key={index}
                className="flex flex-wrap items-center justify-between gap-2 rounded-lg border bg-card p-3"
              >
                <span>
                  <strong>{event.title}</strong>
                  {event.date ? ` · ${event.date}` : ''}
                  {event.place ? ` · ${event.place}` : ''}
                  <span className="block text-sm text-muted-foreground">
                    {t('chapterQuestionnaire.admin.by', { name: who })}
                  </span>
                </span>
                <Link
                  to={paths.eventCreate()}
                  className="text-sm font-medium text-primary underline underline-offset-4"
                >
                  {t('chapterQuestionnaire.admin.createEvent')}
                </Link>
              </li>
            ))}
          </ul>
        )}
      </section>

      <section aria-labelledby="cq-admin-wrong" className="flex flex-col gap-3">
        <h3 id="cq-admin-wrong" className="font-heading text-lg font-bold">
          {t('chapterQuestionnaire.admin.wrong')}
        </h3>
        {reports.length === 0 ? (
          <p className="text-sm text-muted-foreground">
            {t('chapterQuestionnaire.admin.noneWrong')}
          </p>
        ) : (
          <ul className="flex flex-col gap-2">
            {reports.map(({ event, by }) => (
              <li key={event.id} className="rounded-lg border bg-card p-3">
                <Link
                  to={paths.eventEdit(event.id)}
                  className="font-semibold text-primary underline underline-offset-4"
                >
                  {text(event.title)}
                </Link>
                <ul className="mt-1 text-sm text-muted-foreground">
                  {by.map((entry, index) => (
                    <li key={index}>
                      {text(entry.respondent)}
                      {entry.answers.eventsNote ? `: ${entry.answers.eventsNote}` : ''}
                    </li>
                  ))}
                </ul>
              </li>
            ))}
          </ul>
        )}
      </section>

      <section aria-labelledby="cq-admin-notes" className="flex flex-col gap-3">
        <h3 id="cq-admin-notes" className="font-heading text-lg font-bold">
          {t('chapterQuestionnaire.admin.notes')}
        </h3>
        <ul className="flex flex-col gap-2">
          {review.answers.map((entry, index) => (
            <li key={index} className="rounded-lg border bg-card p-3">
              <span className="font-semibold">{text(entry.respondent)}</span>
              <p className="mt-1 whitespace-pre-line">
                {entry.answers.generalNote ?? (
                  <span className="text-muted-foreground">
                    {t('chapterQuestionnaire.admin.empty')}
                  </span>
                )}
              </p>
              {entry.answers.eventsNote && entry.answers.wrongEventIds.length === 0 ? (
                <p className="mt-1 text-sm whitespace-pre-line">{entry.answers.eventsNote}</p>
              ) : null}
              <p className="mt-1 text-sm text-muted-foreground">
                {t('chapterQuestionnaire.admin.contact', {
                  answer:
                    entry.answers.mayContact === null
                      ? t('chapterQuestionnaire.admin.noAnswer')
                      : entry.answers.mayContact
                        ? t('common.labels.yes')
                        : t('common.labels.no'),
                })}
              </p>
            </li>
          ))}
        </ul>
      </section>
    </div>
  );
}
