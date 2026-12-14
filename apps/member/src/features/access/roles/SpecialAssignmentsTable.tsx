import { useMemo } from 'react';
import { useTranslation } from 'react-i18next';

import {
  DataTable,
  DateTime,
  EmptyState,
  StatusBadge,
  type DataTableColumn,
} from '@/components/common';
import { ScopeBadge } from '@/components/common/Badges';
import { useChapterName } from '@/components/common/useChapterName';
import { Button } from '@/components/ui/button';
import type { SpecialAssignmentView } from '@/domain';
import { labelKeys } from '@/i18n/labels';
import { useLocalized } from '@/i18n/public';

import { ClampedText } from './ClampedText';

export interface SpecialAssignmentsTableProps {
  rows: SpecialAssignmentView[] | undefined;
  isLoading: boolean;
  error: unknown;
  onRetry: () => void;
  filtersActive: boolean;
  onClearFilters: () => void;
  /** Holders of `role.assign` see the reason. */
  canAssign: boolean;
  /** Whether the signed-in administrator may revoke this one (a display check; the server re-checks). */
  canRevoke: (row: SpecialAssignmentView) => boolean;
  onRevoke: (row: SpecialAssignmentView) => void;
}

/** Special permissions: a table on desktop, cards on phones. The approver is never shown. */
export function SpecialAssignmentsTable({
  rows,
  isLoading,
  error,
  onRetry,
  filtersActive,
  onClearFilters,
  canAssign,
  canRevoke,
  onRevoke,
}: SpecialAssignmentsTableProps) {
  const { t } = useTranslation();
  const { text } = useLocalized();
  const chapterName = useChapterName();

  const columns = useMemo<DataTableColumn<SpecialAssignmentView>[]>(() => {
    const cols: DataTableColumn<SpecialAssignmentView>[] = [
      {
        id: 'member',
        header: t('accessRoles.columns.member'),
        mobile: 'title',
        sortValue: (row) => text(row.member.displayName),
        cell: (row) => (
          <span className="flex flex-col">
            <span className="font-medium">{text(row.member.displayName)}</span>
            <span className="text-xs text-muted-foreground">
              {chapterName(row.memberChapterId) ?? ''}
            </span>
          </span>
        ),
      },
      {
        id: 'permission',
        header: t('accessRoles.columns.permission'),
        sortValue: (row) => t(labelKeys.permission(row.permission)),
        cell: (row) => t(labelKeys.permission(row.permission)),
      },
      {
        id: 'scope',
        header: t('accessRoles.columns.scope'),
        cell: (row) => (
          <ScopeBadge scope={row.scope} className="h-auto max-w-full shrink whitespace-normal" />
        ),
      },
      {
        id: 'state',
        header: t('accessRoles.columns.state'),
        sortValue: (row) => row.state,
        cell: (row) => <StatusBadge kind="specialAssignment" status={row.state} />,
      },
      {
        id: 'from',
        header: t('accessRoles.columns.from'),
        sortValue: (row) => row.startsAt,
        cell: (row) => <DateTime value={row.startsAt} format="date" />,
      },
      {
        id: 'until',
        header: t('accessRoles.columns.until'),
        sortValue: (row) => row.endsAt,
        cell: (row) => <DateTime value={row.endsAt} format="date" />,
      },
    ];
    if (canAssign) {
      cols.push({
        id: 'reason',
        header: t('accessRoles.columns.reason'),
        mobile: 'full',
        cell: (row) => <ClampedText text={row.reason} />,
      });
      cols.push({
        id: 'actions',
        header: t('accessRoles.columns.actions'),
        hideHeader: true,
        mobile: 'full',
        interactive: true,
        cell: (row) =>
          row.state === 'active' || row.state === 'scheduled' ? (
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={!canRevoke(row)}
              onClick={() => onRevoke(row)}
              aria-label={t('accessRoles.row.revokeLabel', {
                permission: t(labelKeys.permission(row.permission)),
                name: text(row.member.displayName),
              })}
            >
              {t('accessRoles.row.revoke')}
            </Button>
          ) : null,
      });
    }
    return cols;
  }, [t, text, chapterName, canAssign, canRevoke, onRevoke]);

  const empty = filtersActive ? (
    <EmptyState
      title={t('common.states.noResultsTitle')}
      action={
        <Button variant="outline" onClick={onClearFilters}>
          {t('common.actions.clearFilters')}
        </Button>
      }
    />
  ) : (
    <EmptyState
      title={t('accessRoles.empty.specialTitle')}
      description={t('accessRoles.empty.specialDescription')}
    />
  );

  return (
    <DataTable
      caption={t('accessRoles.caption.special')}
      data={rows}
      columns={columns}
      getRowId={(row) => row.id}
      isLoading={isLoading}
      error={error}
      onRetry={onRetry}
      emptyState={empty}
    />
  );
}
