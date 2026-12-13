import { useTranslation } from 'react-i18next';
import { Link } from 'react-router';

import { Section } from '@/components/common/Section';
import { useChapterName } from '@/components/common/useChapterName';
import {
  Table,
  TableBody,
  TableCaption,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import type { ObligatoryDayEvent } from '@/domain';
import { OBLIGATORY_DAYS, type DayProgress, type OverviewRow } from '@/domain/rules/obligatoryDays';
import { labelKeys } from '@/i18n/labels';
import { useFormatters } from '@/i18n/public';
import { paths } from '@/lib/routes';

function useCellText() {
  const { t } = useTranslation();
  const { date } = useFormatters();
  return (cell: DayProgress): { text: string; event: ObligatoryDayEvent | null } => {
    const state = t(`obligatoryDays.overview.${cell.state}`);
    return cell.event
      ? {
          text: t('obligatoryDays.overview.withDate', { state, date: date(cell.event.startsAt) }),
          event: cell.event,
        }
      : { text: state, event: null };
  };
}

function CellContent({ cell }: { cell: DayProgress }) {
  const cellText = useCellText();
  const { text, event } = cellText(cell);
  return event ? (
    <Link
      to={paths.eventDetail(event.eventId)}
      className="rounded-sm underline underline-offset-4 focus-ring"
    >
      {text}
    </Link>
  ) : (
    <span className="text-muted-foreground">{text}</span>
  );
}

/**
 * National staff's view: every chapter's progress on the seven days, plus the national events.
 * A table from md up, one card per chapter below it.
 */
export function ObligatoryDaysOverview({ rows, year }: { rows: OverviewRow[]; year: number }) {
  const { t } = useTranslation();
  const chapterName = useChapterName();
  const rowName = (row: OverviewRow) =>
    row.chapterId
      ? (chapterName(row.chapterId) ?? row.chapterId)
      : t('obligatoryDays.overview.national');

  return (
    <Section title={t('obligatoryDays.overview.title', { year })} headingLevel={3}>
      <div className="hidden md:block">
        <Table>
          <TableCaption>{t('obligatoryDays.overview.caption', { year })}</TableCaption>
          <TableHeader>
            <TableRow>
              <TableHead scope="col">{t('obligatoryDays.overview.chapter')}</TableHead>
              {OBLIGATORY_DAYS.map((day) => (
                <TableHead key={day.id} scope="col" className="whitespace-normal">
                  {t(labelKeys.obligatoryDay(day.id))}
                </TableHead>
              ))}
            </TableRow>
          </TableHeader>
          <TableBody>
            {rows.map((row) => (
              <TableRow key={row.chapterId ?? 'national'}>
                <TableHead scope="row" className="whitespace-normal">
                  {rowName(row)}
                </TableHead>
                {row.cells.map((cell) => (
                  <TableCell key={cell.day} className="whitespace-normal">
                    <CellContent cell={cell} />
                  </TableCell>
                ))}
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </div>
      <ul className="flex flex-col gap-3 md:hidden">
        {rows.map((row) => (
          <li key={row.chapterId ?? 'national'} className="rounded-lg border bg-card p-4 shadow-xs">
            <h4 className="mb-2 font-sans text-base font-bold">{rowName(row)}</h4>
            <dl className="flex flex-col gap-1.5 text-sm">
              {row.cells.map((cell) => (
                <div key={cell.day} className="flex flex-col">
                  <dt className="text-muted-foreground">{t(labelKeys.obligatoryDay(cell.day))}</dt>
                  <dd className="font-semibold">
                    <CellContent cell={cell} />
                  </dd>
                </div>
              ))}
            </dl>
          </li>
        ))}
      </ul>
    </Section>
  );
}
