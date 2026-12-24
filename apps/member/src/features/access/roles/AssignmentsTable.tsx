import { useId, useMemo } from 'react';
import { useTranslation } from 'react-i18next';

import type { AssignRoleDenial } from '@/auth/policy';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { DataTable, DateTime, EmptyState, type DataTableColumn } from '@/components/common';
import { RoleBadge, ScopeBadge } from '@/components/common/Badges';
import { useChapterName } from '@/components/common/useChapterName';
import { useMember } from '@/data/hooks';
import type { ID, LocalizedText, RoleAssignmentView } from '@/domain';
import { labelKeys } from '@/i18n/labels';
import { useLocalized } from '@/i18n/public';

import { ClampedText } from './ClampedText';
import { explainDenial } from './rolesView';

/** Long role names wrap inside the card instead of widening the page on a phone. */
const WRAP = 'h-auto max-w-full shrink whitespace-normal text-start';

export interface AssignmentsTableProps {
  rows: RoleAssignmentView[] | undefined;
  isLoading: boolean;
  error: unknown;
  onRetry: () => void;
  filtersActive: boolean;
  onClearFilters: () => void;
  /** Ended roles are listed, so the "Ended" column is shown. */
  showEnded: boolean;
  /** Holders of `role.assign`: they see who assigned and why, and can end a role. */
  canAssign: boolean;
  /** The title of the position a mapped role comes from. */
  positionTitle: (mappingId: ID | null) => LocalizedText | null;
  /** Why the signed-in administrator cannot end this role (undefined = allowed). */
  denialFor: (row: RoleAssignmentView) => AssignRoleDenial | undefined;
  onEnd: (row: RoleAssignmentView) => void;
}

/** Display name of the one who assigned; "Registry import" when nobody did. */
function AssignedBy({ userId }: { userId: ID | null }) {
  const { t } = useTranslation();
  const { text } = useLocalized();
  const member = useMember(userId);
  if (!userId) {
    return <span className="text-muted-foreground">{t('accessRoles.row.byImport')}</span>;
  }
  if (!member.data) {
    return (
      <span className="text-muted-foreground">
        <span aria-hidden="true">–</span>
        <span className="sr-only">{t('accessRoles.row.unknownPerson')}</span>
      </span>
    );
  }
  return <span>{text(member.data.displayName)}</span>;
}

/** Role holders: a table on desktop, cards on phones. */
export function AssignmentsTable({
  rows,
  isLoading,
  error,
  onRetry,
  filtersActive,
  onClearFilters,
  showEnded,
  canAssign,
  positionTitle,
  denialFor,
  onEnd,
}: AssignmentsTableProps) {
  const { t } = useTranslation();
  const { text } = useLocalized();
  const chapterName = useChapterName();
  const hintBase = useId();

  const columns = useMemo<DataTableColumn<RoleAssignmentView>[]>(() => {
    const cols: DataTableColumn<RoleAssignmentView>[] = [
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
        id: 'role',
        header: t('accessRoles.columns.role'),
        sortValue: (row) => t(labelKeys.role(row.role)),
        cell: (row) => <RoleBadge role={row.role} className={WRAP} />,
      },
      {
        id: 'scope',
        header: t('accessRoles.columns.scope'),
        cell: (row) => <ScopeBadge scope={row.scope} className={WRAP} />,
      },
      {
        id: 'source',
        header: t('accessRoles.columns.source'),
        cell: (row) => (
          <Badge variant={row.source === 'manual' ? 'info' : 'neutral'} className={WRAP}>
            {t(labelKeys.assignmentSource(row.source))}
          </Badge>
        ),
      },
      {
        id: 'since',
        header: t('accessRoles.columns.since'),
        sortValue: (row) => row.assignedAt,
        cell: (row) => <DateTime value={row.assignedAt} format="date" />,
      },
    ];
    if (canAssign) {
      cols.push(
        {
          id: 'assignedBy',
          header: t('accessRoles.columns.assignedBy'),
          cell: (row) => <AssignedBy userId={row.assignedBy} />,
        },
        {
          id: 'reason',
          header: t('accessRoles.columns.reason'),
          mobile: 'full',
          cell: (row) =>
            row.reason ? (
              <ClampedText text={row.reason} />
            ) : (
              <span className="text-muted-foreground">–</span>
            ),
        },
      );
    }
    if (showEnded) {
      cols.push({
        id: 'ended',
        header: t('accessRoles.columns.ended'),
        mobile: 'full',
        cell: (row) =>
          row.endedAt ? (
            <span className="flex flex-col gap-0.5">
              <span>
                <DateTime value={row.endedAt} format="date" />
                {row.endedBy ? ` · ${text(row.endedBy.displayName)}` : ''}
              </span>
              {canAssign && row.endedReason ? <ClampedText text={row.endedReason} /> : null}
            </span>
          ) : (
            <span className="text-muted-foreground">{t('accessRoles.row.open')}</span>
          ),
      });
    }
    if (canAssign) {
      cols.push({
        id: 'actions',
        header: t('accessRoles.columns.actions'),
        hideHeader: true,
        mobile: 'full',
        interactive: true,
        cell: (row) => {
          if (row.endedAt) return null;
          if (row.source === 'office') {
            return (
              <span className="text-sm text-muted-foreground">
                {t('accessRoles.row.fromOffice')}
              </span>
            );
          }
          if (row.source === 'mapping') {
            const title = positionTitle(row.mappingId);
            return (
              <span className="text-sm text-muted-foreground">
                {title
                  ? t('accessRoles.row.fromPosition', { title: text(title) })
                  : t('accessRoles.row.fromPositionUnknown')}
              </span>
            );
          }
          const denial = denialFor(row);
          const hintId = `${hintBase}-${row.id}`;
          return (
            <div className="flex flex-col items-start gap-1">
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={denial !== undefined}
                aria-describedby={denial ? hintId : undefined}
                onClick={() => onEnd(row)}
                aria-label={t('accessRoles.row.endLabel', {
                  role: t(labelKeys.role(row.role)),
                  name: text(row.member.displayName),
                })}
              >
                {t('accessRoles.row.end')}
              </Button>
              {denial ? (
                <span id={hintId} className="text-xs text-muted-foreground">
                  {t(explainDenial(denial))}
                </span>
              ) : null}
            </div>
          );
        },
      });
    }
    return cols;
  }, [t, text, chapterName, canAssign, showEnded, positionTitle, denialFor, onEnd, hintBase]);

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
      title={t('accessRoles.empty.assignmentsTitle')}
      description={t('accessRoles.empty.assignmentsDescription')}
    />
  );

  return (
    <DataTable
      caption={t('accessRoles.caption.assignments')}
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
