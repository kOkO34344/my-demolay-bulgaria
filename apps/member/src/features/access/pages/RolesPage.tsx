/**
 * Role assignments and special assignments (admin). Rendered inside AdminLayout, which owns the page
 * <h1> and the section tabs, so this page starts at <h2>. The route needs role.read: holders of
 * role.assign (the system administrator) change roles; other readers see the rows in their scope,
 * without actions and without the reasons. Filters, the tab and the open dialog live in the URL
 * (?tab=assignments|special&q=&role=&chapter=&state=&ended=1&user=&dialog=assign|special);
 * opening a dialog adds a history entry so Back closes it.
 */
import { PlusIcon } from 'lucide-react';
import { useCallback, useId, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useLocation, useNavigate, useSearchParams } from 'react-router';

import { useCan, usePolicy, useSubject } from '@/auth';
import type { AssignRoleDenial } from '@/auth/policy';
import {
  FilterSelect,
  InfoNotice,
  SearchInput,
  Section,
  type FilterOption,
} from '@/components/common';
import { ResponsiveTabs } from '@/components/common/ResponsiveTabs';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import {
  useChapters,
  usePositionMappings,
  useRoleAssignments,
  useRoleDefinitions,
  useSpecialAssignments,
} from '@/data/hooks';
import {
  SPECIAL_ASSIGNMENT_STATES,
  type ID,
  type RoleAssignmentView,
  type SpecialAssignmentView,
} from '@/domain';
import { labelKeys } from '@/i18n/labels';
import { useLocalized } from '@/i18n/public';

import { AssignRoleDialog } from '../roles/AssignRoleDialog';
import { AssignmentsTable } from '../roles/AssignmentsTable';
import { EndRoleDialog } from '../roles/EndRoleDialog';
import { RevokeSpecialDialog } from '../roles/RevokeSpecialDialog';
import {
  filterAssignments,
  filterSpecial,
  parseRolesQuery,
  type RolesDialog,
  type RolesQuery,
  type RolesTab,
} from '../roles/rolesView';
import { SpecialAssignmentDialog } from '../roles/SpecialAssignmentDialog';
import { SpecialAssignmentsTable } from '../roles/SpecialAssignmentsTable';

/** Marks a history entry that opened a dialog, so closing the dialog can step back. */
const OPENED_DIALOG = { rolesDialog: true };

export default function RolesPage() {
  const { t } = useTranslation();
  const { text } = useLocalized();
  const policy = usePolicy();
  const subject = useSubject();
  const canAssign = useCan('role.assign');
  const navigate = useNavigate();
  const location = useLocation();
  const [params, setParams] = useSearchParams();
  const endedId = useId();

  const query = useMemo(() => parseRolesQuery(params), [params]);
  const tab = query.tab;

  const assignments = useRoleAssignments(
    { includeEnded: query.ended, userId: query.user ?? undefined },
    { enabled: tab === 'assignments' },
  );
  const special = useSpecialAssignments(
    { includeInactive: query.ended, userId: query.user ?? undefined },
    { enabled: tab === 'special' },
  );
  const definitions = useRoleDefinitions();
  const chapters = useChapters();
  const mappings = usePositionMappings({ enabled: tab === 'assignments' });

  const [endTarget, setEndTarget] = useState<RoleAssignmentView | null>(null);
  const [revokeTarget, setRevokeTarget] = useState<SpecialAssignmentView | null>(null);

  const setFilter = useCallback(
    (changes: Record<string, string | null>) => {
      setParams(
        (previous) => {
          const next = new URLSearchParams(previous);
          for (const [key, value] of Object.entries(changes)) {
            if (value === null || value === '' || value === 'all') next.delete(key);
            else next.set(key, value);
          }
          return next;
        },
        { replace: true },
      );
    },
    [setParams],
  );

  const openDialog = useCallback(
    (dialog: RolesDialog) => {
      setParams(
        (previous) => {
          const next = new URLSearchParams(previous);
          next.set('dialog', dialog);
          return next;
        },
        { state: OPENED_DIALOG },
      );
    },
    [setParams],
  );

  const closeDialog = useCallback(() => {
    const opened = (location.state as typeof OPENED_DIALOG | null)?.rolesDialog === true;
    if (opened) {
      void navigate(-1);
      return;
    }
    setParams(
      (previous) => {
        const next = new URLSearchParams(previous);
        next.delete('dialog');
        return next;
      },
      { replace: true },
    );
  }, [location.state, navigate, setParams]);

  const changeTab = (next: RolesTab) =>
    setFilter({ tab: next === 'assignments' ? null : next, role: null, state: null, ended: null });

  // Open roles per person: the target's full roles decide the rank rule (target_outranks).
  const openRolesByUser = useMemo(() => {
    const map = new Map<ID, RoleAssignmentView[]>();
    for (const row of assignments.data ?? []) {
      if (row.endedAt !== null) continue;
      map.set(row.userId, [...(map.get(row.userId) ?? []), row]);
    }
    return map;
  }, [assignments.data]);

  const denialFor = useCallback(
    (row: RoleAssignmentView): AssignRoleDenial | undefined => {
      if (subject && row.userId === subject.userId) return 'self_assignment';
      const others = (openRolesByUser.get(row.userId) ?? [])
        .filter((r) => r.id !== row.id)
        .map((r) => r.role);
      const check = policy.checkAssignRole(row.role, row.scope, {
        userId: row.userId,
        currentRoles: others,
      });
      return check.allowed ? undefined : check.reason;
    },
    [policy, subject, openRolesByUser],
  );

  const positionTitle = useCallback(
    (mappingId: ID | null) =>
      (mappingId ? mappings.data?.find((m) => m.id === mappingId)?.positionTitle : null) ?? null,
    [mappings.data],
  );

  const canRevoke = useCallback(
    (row: SpecialAssignmentView) => policy.canRevokeSpecialAssignment(row),
    [policy],
  );

  const assignmentRows = useMemo(
    () => (assignments.data ? filterAssignments(assignments.data, query) : undefined),
    [assignments.data, query],
  );
  const specialRows = useMemo(
    () => (special.data ? filterSpecial(special.data, query) : undefined),
    [special.data, query],
  );

  const roleOptions = useMemo<FilterOption<RolesQuery['role']>[]>(
    () => [
      { value: 'all', label: t('accessRoles.filters.allRoles') },
      ...[...(definitions.data ?? [])]
        .sort((a, b) => b.rank - a.rank)
        .map((d) => ({ value: d.role, label: t(labelKeys.role(d.role)) })),
    ],
    [definitions.data, t],
  );
  const chapterOptions = useMemo<FilterOption<string>[]>(
    () => [
      { value: 'all', label: t('accessRoles.filters.allChapters') },
      ...(chapters.data ?? []).map((c) => ({ value: c.id, label: text(c.name) })),
    ],
    [chapters.data, text, t],
  );
  const stateOptions = useMemo<FilterOption<RolesQuery['state']>[]>(
    () => [
      { value: 'all', label: t('accessRoles.filters.allStates') },
      ...SPECIAL_ASSIGNMENT_STATES.map((state) => ({
        value: state,
        label: t(labelKeys.specialAssignmentState(state)),
      })),
    ],
    [t],
  );

  const filtersActive =
    query.q.trim() !== '' ||
    query.chapter !== 'all' ||
    (tab === 'assignments' ? query.role !== 'all' : query.state !== 'all');
  const clearFilters = () => setFilter({ q: null, role: null, chapter: null, state: null });

  const count = tab === 'assignments' ? assignmentRows?.length : specialRows?.length;

  const filters = (
    <div className="flex flex-col gap-4">
      {query.user ? (
        <InfoNotice
          tone="info"
          role="status"
          action={
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => setFilter({ user: null })}
            >
              {t('accessRoles.filters.clearUser')}
            </Button>
          }
        >
          {t('accessRoles.filters.userNotice')}
        </InfoNotice>
      ) : null}
      <div className="flex flex-wrap items-end gap-3">
        <SearchInput
          value={query.q}
          onChange={(value) => setFilter({ q: value })}
          label={t('accessRoles.search.label')}
          placeholder={t('accessRoles.search.placeholder')}
          className="w-full sm:w-80"
        />
        {tab === 'assignments' ? (
          <FilterSelect
            label={t('accessRoles.filters.role')}
            value={query.role}
            onValueChange={(value) => setFilter({ role: value })}
            options={roleOptions}
          />
        ) : (
          <FilterSelect
            label={t('accessRoles.filters.state')}
            value={query.state}
            onValueChange={(value) => setFilter({ state: value })}
            options={stateOptions}
          />
        )}
        <FilterSelect
          label={t('accessRoles.filters.chapter')}
          value={query.chapter}
          onValueChange={(value) => setFilter({ chapter: value })}
          options={chapterOptions}
        />
        <div className="flex min-h-9 items-center gap-2">
          <Checkbox
            id={endedId}
            checked={query.ended}
            onCheckedChange={(checked) => setFilter({ ended: checked === true ? '1' : null })}
          />
          <label htmlFor={endedId} className="text-sm">
            {tab === 'assignments'
              ? t('accessRoles.filters.showEnded')
              : t('accessRoles.filters.showInactive')}
          </label>
        </div>
      </div>
      <p role="status" aria-live="polite" className="sr-only">
        {count !== undefined
          ? t(
              tab === 'assignments'
                ? 'accessRoles.resultCount.assignments'
                : 'accessRoles.resultCount.special',
              {
                count,
              },
            )
          : ''}
      </p>
    </div>
  );

  const actions = canAssign ? (
    tab === 'assignments' ? (
      <Button type="button" onClick={() => openDialog('assign')}>
        <PlusIcon aria-hidden="true" />
        {t('accessRoles.assign.open')}
      </Button>
    ) : (
      <Button type="button" onClick={() => openDialog('special')}>
        <PlusIcon aria-hidden="true" />
        {t('accessRoles.special.open')}
      </Button>
    )
  ) : null;

  return (
    <>
      <Section
        title={t('accessRoles.title')}
        description={t('accessRoles.description')}
        headingLevel={2}
        actions={actions}
      >
        {!canAssign ? <InfoNotice tone="info">{t('accessRoles.readOnly')}</InfoNotice> : null}
        <ResponsiveTabs<RolesTab>
          label={t('accessRoles.tabs.label')}
          value={tab}
          onValueChange={changeTab}
          tabs={[
            {
              value: 'assignments',
              label: t('accessRoles.tabs.assignments'),
              content: (
                <div className="flex flex-col gap-4">
                  {filters}
                  <AssignmentsTable
                    rows={assignmentRows}
                    isLoading={assignments.isPending}
                    error={assignments.error}
                    onRetry={() => void assignments.refetch()}
                    filtersActive={filtersActive}
                    onClearFilters={clearFilters}
                    showEnded={query.ended}
                    canAssign={canAssign}
                    positionTitle={positionTitle}
                    denialFor={denialFor}
                    onEnd={setEndTarget}
                  />
                </div>
              ),
            },
            {
              value: 'special',
              label: t('accessRoles.tabs.special'),
              content: (
                <div className="flex flex-col gap-4">
                  {filters}
                  <SpecialAssignmentsTable
                    rows={specialRows}
                    isLoading={special.isPending}
                    error={special.error}
                    onRetry={() => void special.refetch()}
                    filtersActive={filtersActive}
                    onClearFilters={clearFilters}
                    canAssign={canAssign}
                    canRevoke={canRevoke}
                    onRevoke={setRevokeTarget}
                  />
                </div>
              ),
            },
          ]}
        />
      </Section>

      {canAssign ? (
        <>
          <AssignRoleDialog
            open={query.dialog === 'assign'}
            onOpenChange={(open) => {
              if (!open) closeDialog();
            }}
          />
          <SpecialAssignmentDialog
            open={query.dialog === 'special'}
            onOpenChange={(open) => {
              if (!open) closeDialog();
            }}
          />
          <EndRoleDialog
            assignment={endTarget}
            onOpenChange={(open) => {
              if (!open) setEndTarget(null);
            }}
          />
          <RevokeSpecialDialog
            assignment={revokeTarget}
            onOpenChange={(open) => {
              if (!open) setRevokeTarget(null);
            }}
          />
        </>
      ) : null}
    </>
  );
}
