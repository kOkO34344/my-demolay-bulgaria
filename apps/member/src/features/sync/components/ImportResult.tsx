import { useTranslation } from 'react-i18next';
import { Link } from 'react-router';

import { usePolicy } from '@/auth';
import {
  DataTable,
  DateTime,
  InfoNotice,
  RoleBadge,
  ScopeBadge,
  SectionCard,
  StatusBadge,
  type DataTableColumn,
} from '@/components/common';
import { Alert, AlertDescription } from '@/components/ui/alert';
import type { PositionChange, RoleChange, SyncJobDetail } from '@/domain';
import { useLocalized } from '@/i18n/public';
import { paths } from '@/lib/routes';

const MAX_ROWS = 50;

/** Result of a finished import (applied, failed or discarded). */
export function ImportResult({ detail }: { detail: SyncJobDetail }) {
  const { t } = useTranslation();
  const { text, lang } = useLocalized();
  const policy = usePolicy();
  const { job, result } = detail;

  const title = (
    <span className="flex flex-wrap items-center gap-2">
      <span>{job.filename}</span>
      <StatusBadge kind="sync" status={job.status} />
    </span>
  );

  if (job.status === 'discarded') {
    return (
      <SectionCard title={title} headingLevel={2}>
        <InfoNotice>{t('registryImport.result.discarded')}</InfoNotice>
      </SectionCard>
    );
  }
  if (job.status === 'failed') {
    return (
      <SectionCard title={title} headingLevel={2}>
        <Alert variant="destructive">
          <AlertDescription>{t('registryImport.result.failed')}</AlertDescription>
        </Alert>
      </SectionCard>
    );
  }

  const positionChanges = result?.positionChanges ?? [];
  const roleChanges = result?.roleChanges ?? [];
  const counts = result?.counts ?? job.counts;

  const positionColumns: DataTableColumn<PositionChange>[] = [
    {
      id: 'who',
      header: t('registryImport.result.who'),
      mobile: 'title',
      cell: (row) => <span lang={lang}>{text(row.displayName)}</span>,
    },
    {
      id: 'from',
      header: t('registryImport.result.from'),
      cell: (row) => (row.fromTitle ? text(row.fromTitle) : t('common.labels.none')),
    },
    {
      id: 'to',
      header: t('registryImport.result.to'),
      cell: (row) => (row.toTitle ? text(row.toTitle) : t('common.labels.none')),
    },
  ];
  const roleColumns: DataTableColumn<RoleChange>[] = [
    {
      id: 'who',
      header: t('registryImport.result.who'),
      mobile: 'title',
      cell: (row) => <span lang={lang}>{text(row.displayName)}</span>,
    },
    {
      id: 'from',
      header: t('registryImport.result.from'),
      cell: (row) => <RoleBadge role={row.fromRole} />,
    },
    {
      id: 'to',
      header: t('registryImport.result.to'),
      cell: (row) => <RoleBadge role={row.toRole} />,
    },
    {
      id: 'scope',
      header: t('registryImport.result.scope'),
      cell: (row) => (row.scope ? <ScopeBadge scope={row.scope} /> : t('common.labels.none')),
    },
  ];

  const figures = [
    { id: 'imported', label: t('registryImport.review.imported'), value: counts.imported },
    { id: 'updated', label: t('registryImport.review.updated'), value: counts.updated },
    { id: 'unchanged', label: t('registryImport.review.unchanged'), value: counts.unchanged },
    { id: 'leaving', label: t('registryImport.review.leaving'), value: counts.deactivated },
  ];

  return (
    <SectionCard
      title={title}
      description={
        job.appliedAt ? (
          <>
            {t('registryImport.result.appliedAt')}{' '}
            <DateTime value={job.appliedAt} format="dateTime" />
          </>
        ) : undefined
      }
      headingLevel={2}
    >
      <div className="flex flex-col gap-5">
        <dl className="grid grid-cols-2 gap-3 sm:grid-cols-4">
          {figures.map((figure) => (
            <div key={figure.id} className="rounded-lg border bg-background p-3">
              <dt className="text-sm text-muted-foreground">{figure.label}</dt>
              <dd className="text-2xl font-semibold">{figure.value}</dd>
            </div>
          ))}
        </dl>

        <div className="flex flex-col gap-2">
          <h3 className="text-base font-semibold">{t('registryImport.result.positionChanges')}</h3>
          <DataTable
            caption={t('registryImport.result.positionChanges')}
            data={positionChanges.slice(0, MAX_ROWS)}
            columns={positionColumns}
            getRowId={(row) => row.userId}
            emptyState={
              <p className="p-4 text-sm">{t('registryImport.result.noPositionChanges')}</p>
            }
          />
          {positionChanges.length > MAX_ROWS ? (
            <p className="text-sm text-muted-foreground">
              {t('registryImport.result.more', { count: positionChanges.length - MAX_ROWS })}
            </p>
          ) : null}
        </div>

        <div className="flex flex-col gap-2">
          <h3 className="text-base font-semibold">{t('registryImport.result.roleChanges')}</h3>
          <DataTable
            caption={t('registryImport.result.roleChanges')}
            data={roleChanges.slice(0, MAX_ROWS)}
            columns={roleColumns}
            getRowId={(row) => row.userId}
            emptyState={<p className="p-4 text-sm">{t('registryImport.result.noRoleChanges')}</p>}
          />
          {roleChanges.length > MAX_ROWS ? (
            <p className="text-sm text-muted-foreground">
              {t('registryImport.result.more', { count: roleChanges.length - MAX_ROWS })}
            </p>
          ) : null}
        </div>

        <InfoNotice tone="info">
          {t('registryImport.result.notice')}{' '}
          {policy.canAccessRoute('adminRoles') ? (
            <Link to={paths.adminSection('roles')} className="underline underline-offset-2">
              {t('registryImport.result.rolesLink')}
            </Link>
          ) : null}
          {policy.canAccessRoute('adminRoles') && policy.canAccessRoute('adminMappings')
            ? ' · '
            : null}
          {policy.canAccessRoute('adminMappings') ? (
            <Link to={paths.adminSection('mappings')} className="underline underline-offset-2">
              {t('registryImport.result.mappingsLink')}
            </Link>
          ) : null}
        </InfoNotice>
      </div>
    </SectionCard>
  );
}
