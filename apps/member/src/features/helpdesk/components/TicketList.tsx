import { LifeBuoyIcon } from 'lucide-react';
import { useTranslation } from 'react-i18next';

import {
  DataTable,
  DateTime,
  EmptyState,
  StatusBadge,
  useChapterName,
  type DataTableColumn,
} from '@/components/common';
import { Button } from '@/components/ui/button';
import type { TicketSummary } from '@/domain';
import { useLocalized } from '@/i18n/public';

import type { HelpdeskScope } from '../helpdeskQuery';

export interface TicketListProps {
  scope: HelpdeskScope;
  tickets: TicketSummary[] | undefined;
  isLoading: boolean;
  error: unknown;
  onRetry: () => void;
  filtersActive: boolean;
  onClearFilters: () => void;
  onOpen: (ticketId: string) => void;
}

/**
 * Tickets as cards on phones and a table from md up. Ticket text (the subject) is shown only here
 * and in the drawer, to the two parties. No avatars, e-mail, phone or DeM ID.
 */
export function TicketList({
  scope,
  tickets,
  isLoading,
  error,
  onRetry,
  filtersActive,
  onClearFilters,
  onOpen,
}: TicketListProps) {
  const { t } = useTranslation();
  const { text } = useLocalized();
  const chapterName = useChapterName();
  const queue = scope === 'queue';

  const columns: DataTableColumn<TicketSummary>[] = [
    {
      id: 'subject',
      header: t('helpdesk.table.subject'),
      mobile: 'title',
      cell: (row) => <span className="font-medium break-words">{row.subject}</span>,
    },
    {
      id: 'category',
      header: t('helpdesk.table.category'),
      cell: (row) => t(`helpdesk.categories.${row.category}`),
    },
    {
      id: 'status',
      header: t('helpdesk.table.status'),
      cell: (row) => (
        <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
          <StatusBadge kind="ticket" status={row.status} />
          {!queue && row.status === 'answered' ? (
            <span className="text-xs font-medium">{t('helpdesk.yourTurn')}</span>
          ) : null}
        </span>
      ),
    },
    ...(queue
      ? [
          {
            id: 'requester',
            header: t('helpdesk.table.requester'),
            cell: (row: TicketSummary) => (
              <span className="flex flex-col">
                <span>{text(row.requester.displayName)}</span>
                <span className="text-xs text-muted-foreground">{chapterName(row.chapterId)}</span>
              </span>
            ),
          } satisfies DataTableColumn<TicketSummary>,
        ]
      : []),
    {
      id: 'activity',
      header: queue ? t('helpdesk.table.waitingSince') : t('helpdesk.table.activity'),
      cell: (row) => <DateTime value={row.updatedAt} format="relative" />,
    },
  ];

  const empty = filtersActive ? (
    <EmptyState
      icon={LifeBuoyIcon}
      title={t('helpdesk.filteredEmpty.title')}
      description={t('helpdesk.filteredEmpty.description')}
      action={
        <Button variant="outline" onClick={onClearFilters}>
          {t('common.actions.clearFilters')}
        </Button>
      }
    />
  ) : queue ? (
    <EmptyState
      icon={LifeBuoyIcon}
      title={t('helpdesk.queue.empty.title')}
      description={t('helpdesk.queue.empty.description')}
    />
  ) : (
    <EmptyState
      icon={LifeBuoyIcon}
      title={t('helpdesk.empty.title')}
      description={t('helpdesk.empty.description')}
    />
  );

  return (
    <DataTable
      caption={queue ? t('nav.helpdeskQueue') : t('helpdesk.table.caption')}
      data={tickets}
      columns={columns}
      getRowId={(row) => row.id}
      getRowLabel={(row) => row.subject}
      isLoading={isLoading}
      error={error}
      onRetry={onRetry}
      emptyState={empty}
      onRowClick={(row) => onOpen(row.id)}
    />
  );
}
