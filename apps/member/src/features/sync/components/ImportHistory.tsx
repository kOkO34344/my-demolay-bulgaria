import { useTranslation } from 'react-i18next';

import {
  DataTable,
  DateTime,
  EmptyState,
  SectionCard,
  StatusBadge,
  type DataTableColumn,
} from '@/components/common';
import { useSyncJobs } from '@/data/hooks';
import type { ID, SyncJob } from '@/domain';
import { useLocalized } from '@/i18n/public';

/** The last imports; selecting one shows its review or result. */
export function ImportHistory({
  selectedId,
  onSelect,
}: {
  selectedId: ID | null;
  onSelect: (id: ID) => void;
}) {
  const { t } = useTranslation();
  const { text } = useLocalized();
  const jobs = useSyncJobs();

  const columns: DataTableColumn<SyncJob>[] = [
    {
      id: 'filename',
      header: t('registryImport.history.file'),
      mobile: 'title',
      cell: (job) => (
        <span className={job.id === selectedId ? 'font-semibold' : undefined}>{job.filename}</span>
      ),
    },
    {
      id: 'status',
      header: t('registryImport.history.status'),
      cell: (job) => <StatusBadge kind="sync" status={job.status} />,
    },
    { id: 'rows', header: t('registryImport.history.rows'), cell: (job) => job.rowCount },
    {
      id: 'by',
      header: t('registryImport.history.uploadedBy'),
      cell: (job) =>
        job.uploadedBy ? text(job.uploadedBy.displayName) : t('common.labels.unknown'),
    },
    {
      id: 'at',
      header: t('registryImport.history.uploadedAt'),
      cell: (job) => <DateTime value={job.uploadedAt} format="dateTime" />,
    },
  ];

  return (
    <SectionCard title={t('registryImport.history.title')} headingLevel={2} flush>
      <DataTable
        caption={t('registryImport.history.caption')}
        data={jobs.data}
        columns={columns}
        getRowId={(job) => job.id}
        getRowLabel={(job) => job.filename}
        onRowClick={(job) => onSelect(job.id)}
        isLoading={jobs.isLoading}
        error={jobs.error}
        onRetry={() => void jobs.refetch()}
        emptyState={<EmptyState title={t('registryImport.history.empty')} />}
      />
    </SectionCard>
  );
}
