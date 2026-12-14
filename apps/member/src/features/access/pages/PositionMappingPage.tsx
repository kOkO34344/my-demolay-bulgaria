/**
 * Position-to-role mappings (admin). Rendered inside AdminLayout, which owns the page <h1> and the
 * section tabs, so this page starts at <h2>. The route needs system.manage and
 * role.mapping.manage. Filters and the open form live in the URL
 * (?q=&role=&level=&active=1&mapping=<id>|new&position=<code>); opening the form adds a history
 * entry so Back closes it.
 */
import { PlusIcon, RefreshCwIcon } from 'lucide-react';
import { useCallback, useId, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useLocation, useNavigate, useSearchParams } from 'react-router';

import { useCan, usePolicy } from '@/auth';
import {
  FilterSelect,
  InfoNotice,
  SearchInput,
  Section,
  type FilterOption,
} from '@/components/common';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import {
  useImportedPositions,
  usePositionMappings,
  useRoleDefinitions,
  useSyncExceptions,
} from '@/data/hooks';
import type { PositionRoleMapping } from '@/domain';
import { labelKeys } from '@/i18n/labels';
import { paths } from '@/lib/routes';

import { DeleteMappingDialog } from '../mappings/DeleteMappingDialog';
import { ImportedPositionsPanel } from '../mappings/ImportedPositionsPanel';
import { MappingFormDialog } from '../mappings/MappingFormDialog';
import {
  MAPPING_SCOPE_LEVELS,
  NO_ROLE,
  filterMappings,
  isMappableRole,
  parseMappingsQuery,
  type MappingsQuery,
} from '../mappings/mappingForm';
import { MappingsTable } from '../mappings/MappingsTable';
import { ReapplyDialog } from '../mappings/ReapplyDialog';

/** Marks a history entry that opened the form, so closing the form can step back. */
const OPENED_FORM = { positionMappingForm: true };

export default function PositionMappingPage() {
  const { t } = useTranslation();
  const policy = usePolicy();
  const canManage = useCan('role.mapping.manage');
  const canIntegrate = useCan('integration.manage');
  const canReapply = canManage && canIntegrate;
  const navigate = useNavigate();
  const location = useLocation();
  const [params, setParams] = useSearchParams();
  const reapplyHintId = useId();
  const activeId = useId();

  const mappings = usePositionMappings();
  const positions = useImportedPositions();
  const definitions = useRoleDefinitions();
  const canOpenSync = policy.canAccessRoute('adminSync');
  const unmapped = useSyncExceptions(
    { status: 'open', kind: 'unmapped_position' },
    { enabled: canOpenSync },
  );

  const [deleteTarget, setDeleteTarget] = useState<PositionRoleMapping | null>(null);
  const [reapplyOpen, setReapplyOpen] = useState(false);

  const query = useMemo(() => parseMappingsQuery(params), [params]);
  const filtered = useMemo(
    () => (mappings.data ? filterMappings(mappings.data, query) : undefined),
    [mappings.data, query],
  );
  const filtersActive =
    query.q.trim() !== '' || query.role !== 'all' || query.level !== 'all' || query.activeOnly;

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

  const mappingParam = params.get('mapping');
  const positionParam = params.get('position');
  const editTarget =
    mappingParam && mappingParam !== 'new'
      ? (mappings.data?.find((m) => m.id === mappingParam) ?? null)
      : null;
  const formOpen = canManage && (mappingParam === 'new' || editTarget !== null);

  const openForm = useCallback(
    (id: string, position?: string) => {
      setParams(
        (previous) => {
          const next = new URLSearchParams(previous);
          next.set('mapping', id);
          if (position) next.set('position', position);
          else next.delete('position');
          return next;
        },
        { state: OPENED_FORM },
      );
    },
    [setParams],
  );

  const closeForm = useCallback(() => {
    const opened = (location.state as typeof OPENED_FORM | null)?.positionMappingForm === true;
    if (opened) {
      void navigate(-1);
      return;
    }
    setParams(
      (previous) => {
        const next = new URLSearchParams(previous);
        next.delete('mapping');
        next.delete('position');
        return next;
      },
      { replace: true },
    );
  }, [location.state, navigate, setParams]);

  const roleOptions = useMemo<FilterOption<MappingsQuery['role']>[]>(
    () => [
      { value: 'all', label: t('accessMappings.filters.allRoles') },
      { value: NO_ROLE, label: t('accessMappings.noRoleShort') },
      ...(definitions.data ?? [])
        .filter((d) => isMappableRole(d.role))
        .sort((a, b) => b.rank - a.rank)
        .map((d) => ({ value: d.role, label: t(labelKeys.role(d.role)) })),
    ],
    [definitions.data, t],
  );
  const levelOptions = useMemo<FilterOption<MappingsQuery['level']>[]>(
    () => [
      { value: 'all', label: t('accessMappings.filters.allLevels') },
      ...MAPPING_SCOPE_LEVELS.map((level) => ({
        value: level,
        label: t(labelKeys.scopeLevel(level)),
      })),
    ],
    [t],
  );

  const unmappedCount = unmapped.data?.length ?? 0;

  return (
    <>
      <Section
        title={t('accessMappings.title')}
        description={t('accessMappings.description')}
        headingLevel={2}
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <Button
              type="button"
              variant="outline"
              disabled={!canReapply}
              aria-describedby={canReapply ? undefined : reapplyHintId}
              onClick={() => setReapplyOpen(true)}
            >
              <RefreshCwIcon aria-hidden="true" />
              {t('accessMappings.reapply.button')}
            </Button>
            {canManage ? (
              <Button type="button" onClick={() => openForm('new')}>
                <PlusIcon aria-hidden="true" />
                {t('accessMappings.new')}
              </Button>
            ) : null}
          </div>
        }
      >
        {!canReapply ? (
          <p id={reapplyHintId} className="text-sm text-muted-foreground">
            {t('accessMappings.reapply.needsBoth')}
          </p>
        ) : null}

        <InfoNotice tone="info">{t('accessMappings.notice')}</InfoNotice>

        {canOpenSync && unmappedCount > 0 ? (
          <InfoNotice
            tone="warning"
            role="status"
            action={
              <Button asChild variant="outline" size="sm">
                <Link to={paths.adminSection('sync')}>
                  {t('accessMappings.unmappedNotice.link')}
                </Link>
              </Button>
            }
          >
            {t('accessMappings.unmappedNotice.text', { count: unmappedCount })}
          </InfoNotice>
        ) : null}

        <div className="flex flex-wrap items-end gap-3">
          <SearchInput
            value={query.q}
            onChange={(value) => setFilter({ q: value })}
            label={t('accessMappings.search.label')}
            placeholder={t('accessMappings.search.placeholder')}
            className="w-full sm:w-80"
          />
          <FilterSelect
            label={t('accessMappings.filters.role')}
            value={query.role}
            onValueChange={(value) => setFilter({ role: value })}
            options={roleOptions}
          />
          <FilterSelect
            label={t('accessMappings.filters.level')}
            value={query.level}
            onValueChange={(value) => setFilter({ level: value })}
            options={levelOptions}
          />
          <div className="flex min-h-9 items-center gap-2">
            <Checkbox
              id={activeId}
              checked={query.activeOnly}
              onCheckedChange={(checked) => setFilter({ active: checked === true ? '1' : null })}
            />
            <label htmlFor={activeId} className="text-sm">
              {t('accessMappings.filters.activeOnly')}
            </label>
          </div>
        </div>

        <p role="status" aria-live="polite" className="sr-only">
          {filtered ? t('accessMappings.resultCount', { count: filtered.length }) : ''}
        </p>

        <MappingsTable
          mappings={filtered}
          isLoading={mappings.isPending}
          error={mappings.error}
          onRetry={() => void mappings.refetch()}
          filtersActive={filtersActive}
          onClearFilters={() => setFilter({ q: null, role: null, level: null, active: null })}
          onEdit={canManage ? (mapping) => openForm(mapping.id) : undefined}
          onDelete={canManage ? setDeleteTarget : undefined}
        />
      </Section>

      <Section
        title={t('accessMappings.positions.title')}
        description={t('accessMappings.positions.description')}
        headingLevel={2}
      >
        <ImportedPositionsPanel
          positions={positions.data}
          mappings={mappings.data}
          isLoading={positions.isPending}
          error={positions.error}
          onRetry={() => void positions.refetch()}
          onCreateMapping={canManage ? (code) => openForm('new', code) : undefined}
        />
      </Section>

      <MappingFormDialog
        // A fresh form for each mapping, never a leftover from the previous one.
        key={`${mappingParam ?? 'closed'}:${positionParam ?? ''}`}
        open={formOpen}
        onOpenChange={(open) => {
          if (!open) closeForm();
        }}
        mapping={editTarget}
        prefillCode={positionParam}
      />
      <DeleteMappingDialog
        mapping={deleteTarget}
        onOpenChange={(open) => {
          if (!open) setDeleteTarget(null);
        }}
      />
      <ReapplyDialog open={reapplyOpen} onOpenChange={setReapplyOpen} />
    </>
  );
}
