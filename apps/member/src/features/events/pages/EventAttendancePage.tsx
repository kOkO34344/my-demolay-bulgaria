import { useCallback, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useParams, useSearchParams } from 'react-router';
import { toast } from 'sonner';

import { usePolicy } from '@/auth';
import { StatusBadge } from '@/components/common/Badges';
import { ErrorState } from '@/components/common/ErrorState';
import { TableSkeleton } from '@/components/common/LoadingSkeletons';
import { PageHeader } from '@/components/common/PageHeader';
import { PermissionDenied } from '@/components/common/PermissionDenied';
import { PageStack } from '@/components/common/Section';
import { UnsavedChangesGuard } from '@/components/common/UnsavedChangesGuard';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Spinner } from '@/components/ui/spinner';
import { errorMessageKey, ValidationError } from '@/data/errors';
import { useAttendance, useEvent, useRecordAttendance } from '@/data/hooks';
import type { AttendanceStatus } from '@/domain';
import { canRecordAttendanceAt, hasEventStarted } from '@/domain/rules';
import { useFormatters, useLocalized } from '@/i18n/public';
import { clock } from '@/lib/clock';
import { paths } from '@/lib/routes';

import {
  diffAttendance,
  markGoingPresent,
  markUnmarkedAbsent,
  pruneDraft,
  summarize,
  type AttendanceDraft,
} from '../attendanceForm';
import { AttendanceNotice, type AttendanceMode } from '../components/attendance/AttendanceNotice';
import { AttendanceSheet } from '../components/attendance/AttendanceSheet';
import { AttendanceSummary } from '../components/attendance/AttendanceSummary';
import { AttendanceToolbar } from '../components/attendance/AttendanceToolbar';

/**
 * Attendance sheet of one event. Editable for `attendance.manage` holders once a published event
 * has started; read-only (with the reason) otherwise. Only the changed rows are saved.
 */
export default function EventAttendancePage() {
  const { t } = useTranslation();
  const { eventId = '' } = useParams();
  const { pick, text } = useLocalized();
  const { dateRange, relative } = useFormatters();
  const policy = usePolicy();
  const [params, setParams] = useSearchParams();
  const allowed = policy.canAccessRoute('eventAttendance');
  const eventQuery = useEvent(eventId, { enabled: allowed });
  const event = eventQuery.data;
  const mayView = !!event && policy.canViewAttendance(event);
  const sheet = useAttendance(eventId, { enabled: allowed && mayView });
  const record = useRecordAttendance();

  const [draft, setDraft] = useState<AttendanceDraft>({});
  const [message, setMessage] = useState<string | null>(null);
  const [errorText, setErrorText] = useState<string | null>(null);

  const query = params.get('q') ?? '';
  const setQuery = useCallback(
    (value: string) =>
      setParams(
        (previous) => {
          const next = new URLSearchParams(previous);
          if (value) next.set('q', value);
          else next.delete('q');
          return next;
        },
        { replace: true },
      ),
    [setParams],
  );

  const entries = useMemo(() => sheet.data ?? [], [sheet.data]);
  const needle = query.trim().toLowerCase();
  const visible = useMemo(
    () =>
      needle
        ? entries.filter((entry) =>
            [entry.person.displayName.en, entry.person.displayName.bg].some((name) =>
              name.toLowerCase().includes(needle),
            ),
          )
        : entries,
    [entries, needle],
  );

  const backLink = { to: paths.eventDetail(eventId), label: t('attendance.backToEvent') };
  const pageTitle = t('shell.routes.eventAttendance');

  if (!allowed) return <PermissionDenied />;

  if (eventQuery.isPending) {
    return (
      <>
        <PageHeader title={pageTitle} backLink={backLink} documentTitle={null} />
        <TableSkeleton />
      </>
    );
  }
  if (eventQuery.isError || !event) {
    return (
      <>
        <PageHeader title={pageTitle} backLink={backLink} documentTitle={null} />
        <ErrorState
          error={eventQuery.error}
          onRetry={() => void eventQuery.refetch()}
          isRetrying={eventQuery.isRefetching}
        />
      </>
    );
  }
  if (!mayView) return <PermissionDenied />;

  const content = pick(event.translations);
  const now = clock.now();
  const editable = policy.canManageAttendance(event) && canRecordAttendanceAt(event, now);
  const mode: AttendanceMode = editable
    ? 'editable'
    : event.status === 'draft'
      ? 'draft'
      : event.status === 'cancelled'
        ? 'cancelled'
        : !hasEventStarted(event, now)
          ? 'notStarted'
          : 'viewOnly';

  const changes = diffAttendance(entries, draft);
  const dirty = changes.length > 0;
  const counts = summarize(entries, draft);
  const lastRecorded = entries.reduce<string | null>(
    (latest, entry) =>
      entry.record && (!latest || entry.record.recordedAt > latest)
        ? entry.record.recordedAt
        : latest,
    null,
  );
  const canMarkAbsent = markUnmarkedAbsent(entries, draft).changed > 0;
  const goingDraft = markGoingPresent(entries, draft);
  const canMarkGoing = Object.keys(goingDraft).length > Object.keys(draft).length;

  const choose = (userId: string, status: AttendanceStatus) => {
    setMessage(null);
    setErrorText(null);
    setDraft((previous) => ({ ...previous, [userId]: status }));
  };

  const markAbsent = () => {
    const result = markUnmarkedAbsent(entries, draft);
    setDraft(result.draft);
    setErrorText(null);
    setMessage(t('attendance.summary.markedAbsent', { count: result.changed }));
  };

  const save = () => {
    setErrorText(null);
    record.mutate(
      { eventId: event.id, records: changes },
      {
        onSuccess: () => {
          setDraft({});
          setMessage(null);
          toast.success(t('attendance.toast.saved', { count: changes.length }));
        },
        onError: (error) => {
          if (error instanceof ValidationError && error.fieldErrors.records) {
            setErrorText(t('attendance.errors.notEligible'));
            void sheet.refetch().then((fresh) => {
              if (fresh.data) setDraft((previous) => pruneDraft(fresh.data, previous));
            });
            return;
          }
          const { key, params: values } = errorMessageKey(error);
          setErrorText(t(key, values));
        },
      },
    );
  };

  return (
    <>
      <PageHeader
        title={<span lang={content.lang}>{content.value?.title}</span>}
        documentTitle={content.value?.title ? `${pageTitle}: ${content.value.title}` : pageTitle}
        description={`${dateRange(event.startsAt, event.endsAt, { withTime: true })} · ${
          event.chapterName ? text(event.chapterName) : t('audience.scope.national')
        }`}
        backLink={backLink}
        meta={<StatusBadge kind="event" status={event.status} />}
      />
      <UnsavedChangesGuard when={dirty} />
      <PageStack>
        <AttendanceNotice mode={mode} />
        {errorText ? (
          <Alert variant="destructive" role="alert">
            <AlertDescription>{errorText}</AlertDescription>
          </Alert>
        ) : null}
        {sheet.isPending ? (
          <TableSkeleton />
        ) : sheet.isError ? (
          <ErrorState
            error={sheet.error}
            onRetry={() => void sheet.refetch()}
            isRetrying={sheet.isRefetching}
          />
        ) : (
          <>
            <AttendanceSummary counts={counts} message={message} />
            <p className="text-sm text-muted-foreground">
              {lastRecorded
                ? t('attendance.lastRecorded', { when: relative(lastRecorded) })
                : t('attendance.neverRecorded')}
            </p>
            <AttendanceToolbar
              query={query}
              onQueryChange={setQuery}
              shown={visible.length}
              canEdit={editable}
              canMarkGoing={canMarkGoing}
              canMarkAbsent={canMarkAbsent}
              dirty={dirty}
              onMarkGoing={() => {
                setMessage(null);
                setDraft(goingDraft);
              }}
              onMarkAbsent={markAbsent}
              onDiscard={() => {
                setDraft({});
                setMessage(null);
                setErrorText(null);
              }}
            />
            <AttendanceSheet
              allEntries={entries}
              entries={visible}
              draft={draft}
              disabled={!editable || record.isPending}
              onChange={choose}
            />
            {editable ? (
              <div
                role="group"
                aria-label={t('attendance.actions.bar')}
                className="sticky bottom-[calc(3.5625rem+env(safe-area-inset-bottom))] z-10 -mx-4 flex flex-wrap items-center gap-2 border-t bg-background/95 px-4 py-3 backdrop-blur supports-[backdrop-filter]:bg-background/80 md:bottom-0 md:mx-0 md:px-0"
              >
                <Button type="button" disabled={!dirty || record.isPending} onClick={save}>
                  {record.isPending ? <Spinner aria-hidden="true" /> : null}
                  {record.isPending
                    ? t('attendance.actions.saving')
                    : dirty
                      ? t('attendance.actions.save', { count: changes.length })
                      : t('attendance.actions.saveIdle')}
                </Button>
              </div>
            ) : null}
          </>
        )}
      </PageStack>
    </>
  );
}
