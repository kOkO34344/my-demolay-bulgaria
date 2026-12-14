import { PlusIcon } from 'lucide-react';
import { useMemo } from 'react';
import { useTranslation } from 'react-i18next';

import { DataTable, EmptyState, type DataTableColumn } from '@/components/common';
import { Badge } from '@/components/ui/badge';
import { RoleBadge } from '@/components/common/Badges';
import { Button } from '@/components/ui/button';
import type { ImportedPositionSummary, PositionRoleMapping } from '@/domain';
import { useLocalized } from '@/i18n/public';

/** Long role names wrap inside the card instead of widening the page on a phone. */
const WRAP = 'h-auto max-w-full shrink whitespace-normal text-start';

export interface ImportedPositionsPanelProps {
  positions: ImportedPositionSummary[] | undefined;
  mappings: PositionRoleMapping[] | undefined;
  isLoading: boolean;
  error: unknown;
  onRetry: () => void;
  /** Shown only when set (the viewer holds `role.mapping.manage`). */
  onCreateMapping?: (code: string) => void;
}

/** Every position code in the registry, with its holders and the mapping that applies to it. */
export function ImportedPositionsPanel({
  positions,
  mappings,
  isLoading,
  error,
  onRetry,
  onCreateMapping,
}: ImportedPositionsPanelProps) {
  const { t } = useTranslation();
  const { text } = useLocalized();

  const columns = useMemo<DataTableColumn<ImportedPositionSummary>[]>(() => {
    const byId = new Map((mappings ?? []).map((m) => [m.id, m]));
    const cols: DataTableColumn<ImportedPositionSummary>[] = [
      {
        id: 'code',
        header: t('accessMappings.columns.code'),
        mobile: 'title',
        sortValue: (p) => p.code,
        cell: (p) => <code className="text-xs font-medium break-all">{p.code}</code>,
      },
      {
        id: 'title',
        header: t('accessMappings.columns.title'),
        cell: (p) => text(p.title),
      },
      {
        id: 'level',
        header: t('accessMappings.positions.level'),
        cell: (p) => t(`accessMappings.positions.levels.${p.level}`),
      },
      {
        id: 'holders',
        header: t('accessMappings.positions.holders'),
        align: 'end',
        sortValue: (p) => p.memberCount,
        cell: (p) => p.memberCount,
      },
      {
        id: 'mapping',
        header: t('accessMappings.positions.mapping'),
        cell: (p) => {
          const mapping = p.mappingId ? byId.get(p.mappingId) : undefined;
          if (!mapping) {
            return <Badge variant="warning">{t('accessMappings.positions.unmapped')}</Badge>;
          }
          return mapping.role ? (
            <RoleBadge role={mapping.role} className={WRAP} />
          ) : (
            <span className="text-muted-foreground">{t('accessMappings.noRoleShort')}</span>
          );
        },
      },
    ];
    if (onCreateMapping) {
      cols.push({
        id: 'actions',
        header: t('accessMappings.columns.actions'),
        hideHeader: true,
        mobile: 'full',
        interactive: true,
        cell: (p) =>
          p.mappingId ? null : (
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => onCreateMapping(p.code)}
              aria-label={t('accessMappings.positions.createFor', { code: p.code })}
            >
              <PlusIcon aria-hidden="true" />
              {t('accessMappings.positions.create')}
            </Button>
          ),
      });
    }
    return cols;
  }, [t, text, mappings, onCreateMapping]);

  return (
    <DataTable
      caption={t('accessMappings.positions.caption')}
      data={positions}
      columns={columns}
      getRowId={(p) => p.code}
      isLoading={isLoading}
      error={error}
      onRetry={onRetry}
      emptyState={
        <EmptyState
          title={t('accessMappings.positions.empty.title')}
          description={t('accessMappings.positions.empty.description')}
        />
      }
    />
  );
}
