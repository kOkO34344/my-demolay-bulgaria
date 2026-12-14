import { useState } from 'react';
import { useTranslation } from 'react-i18next';

import {
  DataTable,
  DateTime,
  EmptyState,
  FilterSelect,
  SectionCard,
  SegmentedFilter,
  StatusBadge,
  type DataTableColumn,
} from '@/components/common';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { useSyncExceptions } from '@/data/hooks';
import {
  SYNC_EXCEPTION_KINDS,
  type SyncException,
  type SyncExceptionKind,
  type SyncExceptionStatus,
} from '@/domain';
import { labelKeys, useLocalized } from '@/i18n/public';

import { ExceptionDialog } from './ExceptionDialog';

export type ExceptionStatusFilter = SyncExceptionStatus | 'all';
export type ExceptionKindFilter = SyncExceptionKind | 'all';

export interface ExceptionsQueueProps {
  status: ExceptionStatusFilter;
  kind: ExceptionKindFilter;
  onFilterChange: (next: { status?: ExceptionStatusFilter; kind?: ExceptionKindFilter }) => void;
  canManage: boolean;
}

/** All exceptions with status and kind filters; Resolve and Ignore open the dialog. */
export function ExceptionsQueue({ status, kind, onFilterChange, canManage }: ExceptionsQueueProps) {
  const { t } = useTranslation();
  const { text, lang } = useLocalized();
  const exceptions = useSyncExceptions({ status, kind });
  const [target, setTarget] = useState<{
    exception: SyncException;
    mode: 'resolve' | 'ignore';
  } | null>(null);

  const columns: DataTableColumn<SyncException>[] = [
    {
      id: 'kind',
      header: t('registryImport.exceptions.kind'),
      mobile: 'title',
      cell: (row) => <Badge variant="warning">{t(labelKeys.syncExceptionKind(row.kind))}</Badge>,
    },
    {
      id: 'ref',
      header: t('registryImport.exceptions.reference'),
      cell: (row) => <span className="font-mono text-xs">{row.externalRef}</span>,
    },
    {
      id: 'details',
      header: t('registryImport.exceptions.details'),
      cell: (row) => <span lang={lang}>{text(row.details)}</span>,
    },
    {
      id: 'status',
      header: t('registryImport.exceptions.status'),
      cell: (row) => <StatusBadge kind="syncException" status={row.status} />,
    },
    {
      id: 'age',
      header: t('registryImport.exceptions.age'),
      cell: (row) => <DateTime value={row.createdAt} format="relative" />,
    },
    {
      id: 'actions',
      header: t('registryImport.exceptions.actions'),
      hideHeader: true,
      mobile: 'full',
      interactive: true,
      cell: (row) =>
        canManage && row.status === 'open' ? (
          <div className="flex flex-wrap gap-2">
            <Button
              type="button"
              size="sm"
              variant="outline"
              aria-label={t('registryImport.exceptions.resolveRef', { ref: row.externalRef })}
              onClick={() => setTarget({ exception: row, mode: 'resolve' })}
            >
              {t('common.actions.resolve')}
            </Button>
            <Button
              type="button"
              size="sm"
              variant="ghost"
              aria-label={t('registryImport.exceptions.ignoreRef', { ref: row.externalRef })}
              onClick={() => setTarget({ exception: row, mode: 'ignore' })}
            >
              {t('common.actions.ignore')}
            </Button>
          </div>
        ) : null,
    },
  ];

  return (
    <SectionCard
      title={t('registryImport.exceptions.title')}
      headingLevel={2}
      flush
      id="registry-exceptions"
    >
      <DataTable
        caption={t('registryImport.exceptions.caption')}
        data={exceptions.data}
        columns={columns}
        getRowId={(row) => row.id}
        isLoading={exceptions.isLoading}
        error={exceptions.error}
        onRetry={() => void exceptions.refetch()}
        toolbar={
          <div className="flex max-w-full min-w-0 flex-wrap items-end gap-3">
            <SegmentedFilter
              label={t('registryImport.exceptions.statusFilter')}
              value={status}
              onValueChange={(value) => onFilterChange({ status: value })}
              options={[
                { value: 'open', label: t('syncExceptionStatus.open') },
                { value: 'resolved', label: t('syncExceptionStatus.resolved') },
                { value: 'ignored', label: t('syncExceptionStatus.ignored') },
                { value: 'all', label: t('registryImport.exceptions.all') },
              ]}
            />
            <FilterSelect
              label={t('registryImport.exceptions.kindFilter')}
              value={kind}
              onValueChange={(value) => onFilterChange({ kind: value })}
              options={[
                { value: 'all', label: t('registryImport.exceptions.allKinds') },
                ...SYNC_EXCEPTION_KINDS.map((k) => ({
                  value: k,
                  label: t(labelKeys.syncExceptionKind(k)),
                })),
              ]}
            />
          </div>
        }
        emptyState={<EmptyState title={t('registryImport.exceptions.empty')} />}
      />
      <ExceptionDialog
        key={target?.exception.id ?? 'none'}
        exception={target?.exception ?? null}
        mode={target?.mode ?? 'resolve'}
        onClose={() => setTarget(null)}
      />
    </SectionCard>
  );
}
