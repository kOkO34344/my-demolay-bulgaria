import { MailPlusIcon, SendIcon, UsersIcon } from 'lucide-react';
import { useTranslation } from 'react-i18next';

import { useCan } from '@/auth';
import { DataTable, EmptyState, type DataTableColumn } from '@/components/common';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { useSendClaimLink, useWaves } from '@/data/hooks';
import { errorMessageKey } from '@/data/errors';
import type { ID, Paginated } from '@/domain';
import type { PersonSummary } from '@/domain/types/people';
import { labelKeys } from '@/i18n/labels';
import { useLocalized } from '@/i18n/public';
import { toast } from 'sonner';

import { ClaimStateBadge } from './ClaimStateBadge';
import { usePersonChapterLabel } from './usePersonChapterLabel';

export interface PeopleTableProps {
  page: Paginated<PersonSummary> | undefined;
  isLoading: boolean;
  error: unknown;
  onRetry: () => void;
  filtersActive: boolean;
  onClearFilters: () => void;
  onPageChange: (page: number) => void;
  onOpen: (id: ID) => void;
  /** `person.manage`: selection for the wave assignment. */
  selectedIds: ID[];
  onSelectionChange: (ids: ID[]) => void;
  onAssignWave: (ids: ID[]) => void;
  /** The "No email" view adds the per-row actions. */
  noEmailView: boolean;
  onAddEmail: (id: ID) => void;
}

/** The people table (cards on phones). A name opens the drawer. */
export function PeopleTable({
  page,
  isLoading,
  error,
  onRetry,
  filtersActive,
  onClearFilters,
  onPageChange,
  onOpen,
  selectedIds,
  onSelectionChange,
  onAssignWave,
  noEmailView,
  onAddEmail,
}: PeopleTableProps) {
  const { t, i18n } = useTranslation();
  const { text } = useLocalized();
  const chapterLabel = usePersonChapterLabel();
  const canManage = useCan('person.manage');
  const canWaves = useCan('wave.manage');
  const waves = useWaves({ enabled: canWaves });
  const send = useSendClaimLink();
  const lang = i18n.language === 'bg' ? 'bg' : 'en';
  const otherLang = lang === 'bg' ? 'en' : 'bg';

  const openWaves = new Set(
    (waves.data ?? []).filter((w) => w.status === 'open').map((w) => w.wave),
  );

  const sendNow = (id: ID) =>
    send.mutate(id, {
      onSuccess: () => toast.success(t('adminPeople.toasts.linkSent')),
      onError: (error) => {
        const { key, params } = errorMessageKey(error);
        toast.error(t(key, params));
      },
    });

  const columns: DataTableColumn<PersonSummary>[] = [
    {
      id: 'name',
      header: t('adminPeople.columns.name'),
      mobile: 'title',
      cell: (row) => (
        <span className="flex min-w-0 flex-col">
          <span className="font-medium">{text(row.displayName)}</span>
          {row.displayName[otherLang] && row.displayName[otherLang] !== row.displayName[lang] ? (
            <span className="text-xs text-muted-foreground" lang={otherLang}>
              {row.displayName[otherLang]}
            </span>
          ) : null}
        </span>
      ),
    },
    {
      id: 'demId',
      header: t('adminPeople.columns.demId'),
      cell: (row) =>
        row.demId ?? <span className="text-muted-foreground">{t('adminPeople.noDemId')}</span>,
    },
    {
      id: 'chapter',
      header: t('adminPeople.columns.chapter'),
      cell: (row) => chapterLabel(row),
    },
    {
      id: 'type',
      header: t('adminPeople.columns.type'),
      cell: (row) => t(labelKeys.memberType(row.memberType)),
    },
    {
      id: 'claim',
      header: t('adminPeople.columns.claim'),
      cell: (row) => <ClaimStateBadge state={row.claimState} />,
    },
    {
      id: 'wave',
      header: t('adminPeople.columns.wave'),
      cell: (row) =>
        row.wave === null ? (
          <span className="text-muted-foreground">{t('adminPeople.noWave')}</span>
        ) : (
          t('adminPeople.waveNumber', { wave: row.wave })
        ),
    },
    {
      id: 'flags',
      header: t('adminPeople.columns.flags'),
      cell: (row) => {
        const flags = [
          row.hasEmail ? null : t('adminPeople.flags.noEmail'),
          row.hasBirthDate ? null : t('adminPeople.flags.noBirthDate'),
          row.isMinor ? t('adminPeople.flags.minor') : null,
        ].filter((flag): flag is string => flag !== null);
        return flags.length === 0 ? (
          <span className="text-muted-foreground">
            <span aria-hidden="true">—</span>
            <span className="sr-only">{t('adminPeople.flags.none')}</span>
          </span>
        ) : (
          <span className="flex flex-wrap gap-1">
            {flags.map((flag) => (
              <Badge key={flag} variant="outline">
                {flag}
              </Badge>
            ))}
          </span>
        );
      },
    },
  ];

  if (noEmailView) {
    columns.push({
      id: 'actions',
      header: t('adminPeople.columns.actions'),
      hideHeader: true,
      interactive: true,
      mobile: 'full',
      cell: (row) => (
        <span className="flex flex-wrap gap-2">
          {canManage ? (
            <Button
              type="button"
              variant="outline"
              size="sm"
              aria-label={t('adminPeople.addEmailFor', { name: text(row.displayName) })}
              onClick={() => onAddEmail(row.id)}
            >
              <MailPlusIcon aria-hidden="true" />
              {t('adminPeople.addEmail')}
            </Button>
          ) : null}
          {canWaves && row.wave !== null && openWaves.has(row.wave) ? (
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={send.isPending}
              aria-label={t('adminPeople.sendLinkFor', { name: text(row.displayName) })}
              onClick={() => sendNow(row.id)}
            >
              <SendIcon aria-hidden="true" />
              {t('adminPeople.sendLink')}
            </Button>
          ) : null}
        </span>
      ),
    });
  }

  const empty = filtersActive ? (
    <EmptyState
      icon={UsersIcon}
      title={t('adminPeople.states.filteredTitle')}
      description={t('adminPeople.states.filteredDescription')}
      action={
        <Button variant="outline" onClick={onClearFilters}>
          {t('common.actions.clearFilters')}
        </Button>
      }
    />
  ) : (
    <EmptyState
      icon={UsersIcon}
      title={t('adminPeople.states.emptyTitle')}
      description={t('adminPeople.states.emptyDescription')}
    />
  );

  return (
    <DataTable
      caption={t('adminPeople.caption')}
      data={page?.items}
      columns={columns}
      getRowId={(row) => row.id}
      getRowLabel={(row) => text(row.displayName)}
      isLoading={isLoading}
      error={error}
      onRetry={onRetry}
      emptyState={empty}
      onRowClick={(row) => onOpen(row.id)}
      {...(canManage
        ? {
            selectable: true,
            selectedIds,
            onSelectionChange,
            bulkActions: (ids: string[]) => (
              <Button type="button" size="sm" onClick={() => onAssignWave(ids)}>
                {t('adminPeople.assignWave.open', { count: ids.length })}
              </Button>
            ),
          }
        : {})}
      pagination={
        page
          ? { page: page.page, pageSize: page.pageSize, total: page.total, onPageChange }
          : undefined
      }
    />
  );
}
