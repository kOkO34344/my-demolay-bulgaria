import { Link } from 'react-router';
import { useTranslation } from 'react-i18next';

import { useChapterName } from '@/components/common';
import { InfoNotice } from '@/components/common/InfoNotice';
import type { WaveNumber, WavePreview as WavePreviewCounts } from '@/domain/types/people';

export interface WavePreviewProps {
  counts: WavePreviewCounts;
  /** Set when the previous wave has nobody signed up yet (a non-blocking warning). */
  previousWave?: WaveNumber | null;
}

/** Counts for a wave, by chapter. Never a name: people without an email are only a number. */
export function WavePreview({ counts, previousWave }: WavePreviewProps) {
  const { t } = useTranslation();
  const chapterName = useChapterName();
  const rows: { id: string; label: string; value: number }[] = [
    { id: 'eligible', label: t('adminWaves.preview.eligible'), value: counts.eligible },
    { id: 'withoutEmail', label: t('adminWaves.preview.withoutEmail'), value: counts.withoutEmail },
    {
      id: 'alreadyInvited',
      label: t('adminWaves.preview.alreadyInvited'),
      value: counts.alreadyInvited,
    },
    {
      id: 'alreadyClaimed',
      label: t('adminWaves.preview.alreadyClaimed'),
      value: counts.alreadyClaimed,
    },
    { id: 'minors', label: t('adminWaves.preview.minors'), value: counts.minorsAmongEligible },
    { id: 'remindable', label: t('adminWaves.preview.remindable'), value: counts.remindable },
  ];

  return (
    <div
      className="flex flex-col gap-4 rounded-lg border bg-card p-4"
      data-wave-preview={counts.wave}
    >
      <div className="flex flex-col gap-1">
        <h3 className="text-base font-semibold">
          {t('adminWaves.previewHeading', { wave: counts.wave })}
        </h3>
        <p className="text-sm text-muted-foreground">{t('adminWaves.previewHelp')}</p>
      </div>
      {previousWave ? (
        <InfoNotice tone="warning">
          {t('adminWaves.previousNotClaimed', { previous: previousWave })}
        </InfoNotice>
      ) : null}
      <dl className="grid grid-cols-1 gap-2 sm:grid-cols-2">
        {rows.map((row) => (
          <div
            key={row.id}
            className="flex min-h-11 items-center justify-between gap-3 rounded-md border px-3 py-2"
          >
            <dt className="text-sm">{row.label}</dt>
            <dd className="text-lg font-semibold tabular-nums" data-count={row.id}>
              {row.value}
            </dd>
          </div>
        ))}
      </dl>
      {counts.withoutEmail > 0 ? (
        <InfoNotice
          tone="info"
          action={
            <Link
              to={`/admin/people?view=noEmail&wave=${counts.wave}`}
              className="inline-flex min-h-11 items-center font-medium underline underline-offset-4"
            >
              {t('adminWaves.preview.fixEmailsLink')}
            </Link>
          }
        >
          {t('adminWaves.preview.fixEmails')}
        </InfoNotice>
      ) : null}
      {counts.perChapter.length > 0 ? (
        <div className="flex flex-col gap-2">
          <h4 className="text-sm font-medium">{t('adminWaves.preview.byChapter')}</h4>
          <ul
            aria-label={t('adminWaves.preview.chapterCaption')}
            className="grid grid-cols-1 gap-2 sm:grid-cols-2"
          >
            {counts.perChapter.map((row) => (
              <li
                key={row.chapterId}
                className="flex min-h-11 items-center justify-between gap-3 rounded-md border px-3 py-2 text-sm"
              >
                <span>{chapterName(row.chapterId) ?? t('adminPeople.national')}</span>
                <span className="font-semibold tabular-nums">{row.eligible}</span>
              </li>
            ))}
          </ul>
        </div>
      ) : (
        <p className="text-sm text-muted-foreground">{t('adminWaves.preview.noEligible')}</p>
      )}
    </div>
  );
}
