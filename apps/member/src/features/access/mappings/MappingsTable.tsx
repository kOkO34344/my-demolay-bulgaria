import { PencilIcon, Trash2Icon } from 'lucide-react';
import { useMemo } from 'react';
import { useTranslation } from 'react-i18next';

import {
  DataTable,
  DateTime,
  EmptyState,
  StatusBadge,
  type DataTableColumn,
} from '@/components/common';
import { RoleBadge, ScopeBadge } from '@/components/common/Badges';
import { Button } from '@/components/ui/button';
import { useMember } from '@/data/hooks';
import type { ID, PositionRoleMapping } from '@/domain';
import { useLocalized } from '@/i18n/public';

/** Long role names wrap inside the card instead of widening the page on a phone. */
const WRAP = 'h-auto max-w-full shrink whitespace-normal text-start';

export interface MappingsTableProps {
  mappings: PositionRoleMapping[] | undefined;
  isLoading: boolean;
  error: unknown;
  onRetry: () => void;
  /** True when a filter is active (shows the "no results" state). */
  filtersActive: boolean;
  onClearFilters: () => void;
  /** Edit and delete are shown only when set (the viewer holds `role.mapping.manage`). */
  onEdit?: (mapping: PositionRoleMapping) => void;
  onDelete?: (mapping: PositionRoleMapping) => void;
}

/** Display name of the last editor; "–" when unknown or when the viewer may not read it. */
function UpdatedBy({ userId }: { userId: ID | null }) {
  const { t } = useTranslation();
  const { text } = useLocalized();
  const member = useMember(userId);
  if (!userId) {
    return <span className="text-muted-foreground">{t('accessMappings.table.bySystem')}</span>;
  }
  if (!member.data) {
    return (
      <span className="text-muted-foreground">
        <span aria-hidden="true">–</span>
        <span className="sr-only">{t('accessMappings.table.unknownEditor')}</span>
      </span>
    );
  }
  return <span>{text(member.data.displayName)}</span>;
}

/** The mappings table (cards on phones). */
export function MappingsTable({
  mappings,
  isLoading,
  error,
  onRetry,
  filtersActive,
  onClearFilters,
  onEdit,
  onDelete,
}: MappingsTableProps) {
  const { t } = useTranslation();
  const { text } = useLocalized();

  const columns = useMemo<DataTableColumn<PositionRoleMapping>[]>(() => {
    const cols: DataTableColumn<PositionRoleMapping>[] = [
      {
        id: 'code',
        header: t('accessMappings.columns.code'),
        mobile: 'title',
        sortValue: (m) => m.positionCode,
        cell: (m) => <code className="text-xs font-medium break-all">{m.positionCode}</code>,
      },
      {
        id: 'title',
        header: t('accessMappings.columns.title'),
        sortValue: (m) => text(m.positionTitle),
        cell: (m) => text(m.positionTitle),
      },
      {
        id: 'role',
        header: t('accessMappings.columns.role'),
        cell: (m) =>
          m.role ? (
            <RoleBadge role={m.role} className={WRAP} />
          ) : (
            <span className="text-muted-foreground">{t('accessMappings.noRoleShort')}</span>
          ),
      },
      {
        id: 'scope',
        header: t('accessMappings.columns.scope'),
        cell: (m) => <ScopeBadge scope={{ level: m.scopeLevel }} className={WRAP} />,
      },
      {
        id: 'priority',
        header: t('accessMappings.columns.priority'),
        align: 'end',
        sortValue: (m) => m.priority,
        cell: (m) => m.priority,
      },
      {
        id: 'active',
        header: t('accessMappings.columns.active'),
        cell: (m) => <StatusBadge kind="chapter" status={m.active ? 'active' : 'inactive'} />,
      },
      {
        id: 'updated',
        header: t('accessMappings.columns.updated'),
        sortValue: (m) => m.updatedAt,
        cell: (m) => (
          <span className="flex flex-col">
            <UpdatedBy userId={m.updatedBy} />
            <span className="text-xs text-muted-foreground">
              <DateTime value={m.updatedAt} format="relative" />
            </span>
          </span>
        ),
      },
    ];
    if (onEdit || onDelete) {
      cols.push({
        id: 'actions',
        header: t('accessMappings.columns.actions'),
        hideHeader: true,
        mobile: 'full',
        interactive: true,
        cell: (m) => (
          <div className="flex flex-wrap items-center gap-2">
            {onEdit ? (
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => onEdit(m)}
                aria-label={t('accessMappings.actions.edit', { code: m.positionCode })}
              >
                <PencilIcon aria-hidden="true" />
                {t('common.actions.edit')}
              </Button>
            ) : null}
            {onDelete ? (
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => onDelete(m)}
                aria-label={t('accessMappings.actions.delete', { code: m.positionCode })}
              >
                <Trash2Icon aria-hidden="true" />
                {t('common.actions.delete')}
              </Button>
            ) : null}
          </div>
        ),
      });
    }
    return cols;
  }, [t, text, onEdit, onDelete]);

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
      title={t('accessMappings.empty.title')}
      description={t('accessMappings.empty.description')}
    />
  );

  return (
    <DataTable
      caption={t('accessMappings.caption')}
      data={mappings}
      columns={columns}
      getRowId={(m) => m.id}
      isLoading={isLoading}
      error={error}
      onRetry={onRetry}
      emptyState={empty}
    />
  );
}
