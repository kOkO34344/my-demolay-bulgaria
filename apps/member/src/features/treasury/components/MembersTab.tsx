import { useId } from 'react';
import { useTranslation } from 'react-i18next';

import { DataTable, SearchInput, type DataTableColumn } from '@/components/common';
import { Badge } from '@/components/ui/badge';
import { useDuesMembers } from '@/data/hooks';
import { DB_LIMITS } from '@/domain/limits';
import { MEMBER_DUES_STATES, type MemberDuesRow, type MemberDuesState } from '@/domain/types/dues';
import { useFormatters, useLocalized } from '@/i18n/public';

import { useMoney } from '@/features/dues/lib/money';

import type { TreasuryUrlState } from '../lib/treasuryQuery';
import { ChapterFilter } from './ChapterFilter';
import { ExportButton } from './ExportButton';
import { SELECT_CLASS } from '../lib/fieldProps';
import { Field } from './Field';

const PAGE_SIZE = DB_LIMITS.DUES_PAGE_MAX;

/**
 * The members of the reader's scope with their balance, arrears and, in a column of its own, the old debts (never added
 * to the balance). In `old` mode the server filters the people with old debts. A row opens the person's ledger.
 */
export function MembersTab({
  state,
  readsAll,
  mode,
  onChange,
}: {
  state: TreasuryUrlState;
  readsAll: boolean;
  mode: 'all' | 'old';
  onChange: (patch: Partial<TreasuryUrlState>) => void;
}) {
  const { t } = useTranslation();
  const { text } = useLocalized();
  const money = useMoney();
  const fmt = useFormatters();
  const stateId = useId();
  const members = useDuesMembers({
    ...(state.chapter ? { chapterId: state.chapter } : {}),
    ...(mode === 'old' ? { state: 'legacy' as const } : state.state ? { state: state.state } : {}),
    ...(state.q ? { q: state.q } : {}),
    limit: PAGE_SIZE,
    offset: (state.page - 1) * PAGE_SIZE,
  });
  // In `old` mode the server keeps the people with old debts (state `legacy`), so the pages count them alone.
  const rows = members.data?.items;

  const columns: DataTableColumn<MemberDuesRow>[] = [
    {
      id: 'name',
      header: t('treasury.members.name'),
      cell: (r) => text(r.displayName),
      mobile: 'title',
    },
    {
      id: 'demId',
      header: t('treasury.members.demId'),
      cell: (r) => r.demId ?? t('treasury.members.noDemId'),
    },
    { id: 'chapter', header: t('treasury.overview.chapter'), cell: (r) => text(r.chapterName) },
    ...(mode === 'all'
      ? ([
          {
            id: 'cadence',
            header: t('treasury.drawer.plan'),
            cell: (r) => t(`dues.cadence.${r.cadence}`),
          },
          {
            id: 'balance',
            header: t('treasury.drawer.balance'),
            cell: (r) => money.eur(r.balanceCents),
            align: 'end',
          },
          {
            id: 'arrears',
            header: t('treasury.drawer.arrears'),
            cell: (r) =>
              r.arrearsCents > 0 ? (
                <Badge variant="destructive">{money.eur(r.arrearsCents)}</Badge>
              ) : (
                money.eur(0)
              ),
            align: 'end',
          },
        ] satisfies DataTableColumn<MemberDuesRow>[])
      : []),
    {
      id: 'old',
      header: t('treasury.members.oldDebts'),
      cell: (r) =>
        r.legacyBalanceCents === null
          ? t('treasury.members.none')
          : money.eur(r.legacyBalanceCents),
      align: 'end',
    },
    ...(mode === 'all'
      ? ([
          {
            id: 'last',
            header: t('treasury.members.lastPayment'),
            cell: (r) =>
              r.lastPaymentOn
                ? fmt.date(`${r.lastPaymentOn}T12:00:00Z`)
                : t('treasury.members.never'),
          },
          {
            id: 'account',
            header: t('treasury.members.account'),
            cell: (r) => t(`dues.accountState.${r.accountState}`),
          },
        ] satisfies DataTableColumn<MemberDuesRow>[])
      : []),
  ];

  return (
    <DataTable
      data={rows}
      columns={columns}
      getRowId={(r) => r.id}
      getRowLabel={(r) => text(r.displayName)}
      caption={mode === 'old' ? t('treasury.old.caption') : t('treasury.members.caption')}
      isLoading={members.isPending}
      error={members.error}
      onRetry={() => void members.refetch()}
      onRowClick={(r) => onChange({ person: r.id })}
      emptyState={
        <p className="p-4 text-sm text-muted-foreground">
          {mode === 'old' ? t('treasury.old.empty') : t('treasury.members.empty')}
        </p>
      }
      pagination={
        members.data && members.data.total > PAGE_SIZE
          ? {
              page: state.page,
              pageSize: PAGE_SIZE,
              total: members.data.total,
              onPageChange: (page) => onChange({ page }),
            }
          : undefined
      }
      toolbar={
        <div className="flex flex-col gap-3 sm:flex-row sm:flex-wrap sm:items-end">
          <SearchInput
            value={state.q}
            onChange={(q) => onChange({ q, page: 1 })}
            label={t('treasury.members.search')}
            showLabel
            className="sm:w-72"
          />
          {mode === 'all' && (
            <div className="sm:w-56">
              <Field id={stateId} label={t('treasury.members.state')}>
                <select
                  id={stateId}
                  className={SELECT_CLASS}
                  value={state.state ?? ''}
                  onChange={(e) =>
                    onChange({ state: (e.target.value || null) as MemberDuesState | null, page: 1 })
                  }
                >
                  <option value="">{t('treasury.members.allStates')}</option>
                  {MEMBER_DUES_STATES.map((s) => (
                    <option key={s} value={s}>
                      {t(`dues.memberState.${s}`)}
                    </option>
                  ))}
                </select>
              </Field>
            </div>
          )}
          {readsAll && (
            <div className="sm:w-64">
              <ChapterFilter
                value={state.chapter}
                onChange={(chapter) => onChange({ chapter, page: 1 })}
              />
            </div>
          )}
          <div className="sm:ml-auto">
            <ExportButton
              kind="balances"
              filter={state.chapter ? { chapterId: state.chapter } : undefined}
            />
          </div>
        </div>
      }
    />
  );
}
