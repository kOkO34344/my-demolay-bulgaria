/**
 * Permission catalogue and role matrix (admin, read only). Rendered inside AdminLayout, which owns
 * the page <h1> and the section tabs, so this page starts at <h2>. The data is a static bundle of
 * the tables the policy itself uses; there is no write path (docs/DECISIONS.md decision 19).
 */
import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useSearchParams } from 'react-router';

import { isRole, type PermissionGroup } from '@/auth';
import {
  EmptyState,
  ErrorState,
  FilterSelect,
  InfoNotice,
  ListSkeleton,
  ResponsiveTabs,
  SearchInput,
  SegmentedFilter,
  Section,
  type FilterOption,
} from '@/components/common';
import { useRoleDefinitions } from '@/data/hooks';
import type { Role } from '@/domain';
import { labelKeys } from '@/i18n/labels';

import { PermissionDetail } from '../permissions/PermissionDetail';
import { RoleMatrix } from '../permissions/RoleMatrix';
import { RolePermissionList } from '../permissions/RolePermissionList';
import {
  groupedPermissions,
  isPermissionGroup,
  rolesByRankDescending,
} from '../permissions/permissionsView';

type View = 'roles' | 'permissions';
type Layout = 'list' | 'matrix';

function isView(value: string | null): value is View {
  return value === 'roles' || value === 'permissions';
}

export default function PermissionsPage() {
  const { t, i18n } = useTranslation();
  const [params, setParams] = useSearchParams();
  const [layout, setLayout] = useState<Layout>('list');
  const definitions = useRoleDefinitions();

  const viewParam = params.get('view');
  const view: View = isView(viewParam) ? viewParam : 'roles';
  const groupParam = params.get('group') ?? 'all';
  const group: PermissionGroup | 'all' = isPermissionGroup(groupParam) ? groupParam : 'all';
  const query = params.get('q') ?? '';

  const update = (changes: Record<string, string | null>) =>
    setParams(
      (previous) => {
        const next = new URLSearchParams(previous);
        for (const [key, value] of Object.entries(changes)) {
          if (value) next.set(key, value);
          else next.delete(key);
        }
        return next;
      },
      { replace: true },
    );

  const ordered = useMemo(
    () => (definitions.data ? rolesByRankDescending(definitions.data) : []),
    [definitions.data],
  );
  const roleParam = params.get('role');
  const selected: Role | undefined = roleParam && isRole(roleParam) ? roleParam : ordered[0]?.role;
  const selectedDefinition = ordered.find((d) => d.role === selected);

  // Both languages are searched, whatever the interface language is.
  const needle = query.trim().toLowerCase();
  const en = i18n.getFixedT('en');
  const bg = i18n.getFixedT('bg');
  const matches = (meta: { labelKey: string; descriptionKey: string }) =>
    !needle ||
    [en(meta.labelKey), en(meta.descriptionKey), bg(meta.labelKey), bg(meta.descriptionKey)].some(
      (text) => text.toLowerCase().includes(needle),
    );

  const groups = groupedPermissions(
    (meta) => (group === 'all' || meta.group === group) && matches(meta),
  );

  const roleOptions: Array<FilterOption<Role>> = ordered.map((d) => ({
    value: d.role,
    label: `${t(labelKeys.role(d.role))} (${t('accessPermissions.role.rankShort', { rank: d.rank })})`,
  }));
  const groupOptions: Array<FilterOption<PermissionGroup | 'all'>> = [
    { value: 'all', label: t('accessPermissions.filters.allGroups') },
    ...groupedPermissions().map(({ group: g }) => ({
      value: g,
      label: t(labelKeys.permissionGroup(g)),
    })),
  ];

  let body;
  if (definitions.isPending) {
    body = <ListSkeleton rows={6} label={t('common.states.loading')} />;
  } else if (definitions.isError || !selectedDefinition) {
    body = <ErrorState error={definitions.error} onRetry={() => void definitions.refetch()} />;
  } else {
    const rolesView = (
      <div className="flex flex-col gap-4">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <FilterSelect
            label={t('accessPermissions.filters.role')}
            value={selectedDefinition.role}
            onValueChange={(role) => update({ role })}
            options={roleOptions}
          />
          <SegmentedFilter
            className="hidden md:block"
            label={t('accessPermissions.layout.label')}
            value={layout}
            onValueChange={setLayout}
            options={[
              { value: 'list', label: t('accessPermissions.layout.list') },
              { value: 'matrix', label: t('accessPermissions.layout.matrix') },
            ]}
          />
        </div>
        <div className={layout === 'matrix' ? 'md:hidden' : undefined}>
          <RolePermissionList definition={selectedDefinition} />
        </div>
        {layout === 'matrix' ? (
          <div className="hidden md:block">
            <RoleMatrix roleDefinitions={definitions.data} />
          </div>
        ) : null}
      </div>
    );

    const permissionsView = (
      <div className="flex flex-col gap-4">
        <div className="grid gap-3 sm:grid-cols-[minmax(0,1fr)_auto] sm:items-end">
          <SearchInput
            value={query}
            onChange={(q) => update({ q: q || null })}
            label={t('accessPermissions.filters.search')}
            showLabel
          />
          <FilterSelect
            label={t('accessPermissions.filters.group')}
            value={group}
            onValueChange={(g) => update({ group: g === 'all' ? null : g })}
            options={groupOptions}
          />
        </div>
        {groups.length === 0 ? (
          <EmptyState
            variant="card"
            title={t('common.states.noResultsTitle')}
            description={t('common.states.noResultsFor', { query })}
          />
        ) : (
          groups.map(({ group: g, permissions }) => (
            <section key={g} aria-labelledby={`perm-group-${g}`} className="flex flex-col gap-2">
              <h3 id={`perm-group-${g}`} className="text-lg">
                {t(labelKeys.permissionGroup(g))}
              </h3>
              <ul className="flex flex-col gap-3">
                {permissions.map((meta) => (
                  <PermissionDetail key={meta.permission} meta={meta} />
                ))}
              </ul>
            </section>
          ))
        )}
      </div>
    );

    body = (
      <ResponsiveTabs
        label={t('accessPermissions.views.label')}
        value={view}
        onValueChange={(next) => update({ view: next === 'roles' ? null : next })}
        tabs={[
          { value: 'roles', label: t('accessPermissions.views.roles'), content: rolesView },
          {
            value: 'permissions',
            label: t('accessPermissions.views.permissions'),
            content: permissionsView,
          },
        ]}
      />
    );
  }

  return (
    <Section title={t('nav.admin.permissions')}>
      <InfoNotice title={t('accessPermissions.notice.title')}>
        {t('accessPermissions.notice.body')}
      </InfoNotice>
      {body}
    </Section>
  );
}
