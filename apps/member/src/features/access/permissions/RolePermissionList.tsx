import { useTranslation } from 'react-i18next';

import { Badge } from '@/components/ui/badge';
import type { RoleDefinition } from '@/domain';
import { labelKeys } from '@/i18n/labels';

import { roleGrantsByGroup } from './permissionsView';
import { ScopeGlyphForCell } from './ScopeGlyph';

/** One role's definition and grants grouped by permission group. The phone view and the single-role view. */
export function RolePermissionList({ definition }: { definition: RoleDefinition }) {
  const { t } = useTranslation();
  const groups = roleGrantsByGroup(definition);
  return (
    <div className="flex flex-col gap-5">
      <div className="flex flex-col gap-1 rounded-lg border bg-card p-4">
        <h3 className="text-lg">{t(labelKeys.role(definition.role))}</h3>
        <p className="text-sm text-muted-foreground">
          {t(labelKeys.roleDescription(definition.role))}
        </p>
        <dl className="mt-2 flex flex-wrap gap-x-6 gap-y-1 text-sm">
          <div className="flex gap-1.5">
            <dt className="text-muted-foreground">{t('accessPermissions.role.rank')}</dt>
            <dd className="font-medium">{definition.rank}</dd>
          </div>
          <div className="flex gap-1.5">
            <dt className="text-muted-foreground">{t('accessPermissions.role.level')}</dt>
            <dd className="font-medium">{t(labelKeys.scopeLevel(definition.level))}</dd>
          </div>
          <div className="flex gap-1.5">
            <dt className="text-muted-foreground">{t('accessPermissions.role.grantCount')}</dt>
            <dd className="font-medium">{definition.grants.length}</dd>
          </div>
        </dl>
      </div>
      {groups.map(({ group, grants }) => (
        <section key={group} aria-labelledby={`grants-${definition.role}-${group}`}>
          <h4 id={`grants-${definition.role}-${group}`} className="mb-2 text-base font-semibold">
            {t(labelKeys.permissionGroup(group))}
          </h4>
          <ul className="divide-y rounded-lg border bg-card">
            {grants.map(({ meta, cell }) => (
              <li
                key={meta.permission}
                className="flex flex-col gap-1 px-4 py-3 sm:flex-row sm:items-start sm:justify-between"
              >
                <div className="min-w-0">
                  <p className="font-medium">{t(meta.labelKey)}</p>
                  <p className="text-sm text-muted-foreground">{t(meta.descriptionKey)}</p>
                </div>
                <div className="flex flex-wrap items-center gap-1.5 sm:justify-end">
                  <ScopeGlyphForCell cell={cell} />
                  <span className="text-sm">{t(labelKeys.scopeLevel(cell.scope))}</span>
                  {cell.nationalOnly ? (
                    <Badge variant="outline">{t('accessPermissions.flags.nationalOnly')}</Badge>
                  ) : null}
                  {cell.linked ? (
                    <Badge variant="outline">{t('accessPermissions.flags.linked')}</Badge>
                  ) : null}
                </div>
              </li>
            ))}
          </ul>
        </section>
      ))}
    </div>
  );
}
