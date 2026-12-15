import { useTranslation } from 'react-i18next';
import { Link } from 'react-router';

import { canAccessRoute, isSpecialAssignable, useSubject, type PermissionMeta } from '@/auth';
import { Badge } from '@/components/ui/badge';
import { labelKeys } from '@/i18n/labels';
import { paths } from '@/lib/routes';

import { holdersOf } from './permissionsView';
import { ScopeGlyphForCell } from './ScopeGlyph';

/** One permission: what it is, the scope levels it can be held at, who holds it and how. */
export function PermissionDetail({ meta }: { meta: PermissionMeta }) {
  const { t } = useTranslation();
  const subject = useSubject();
  const holders = holdersOf(meta.permission);
  const special = isSpecialAssignable(meta.permission);
  return (
    <li className="flex flex-col gap-3 rounded-lg border bg-card p-4">
      <div className="flex flex-col gap-1">
        <div className="flex flex-wrap items-center gap-2">
          <h4 className="text-base font-semibold">{t(meta.labelKey)}</h4>
          {special ? <Badge variant="outline">{t('accessPermissions.flags.special')}</Badge> : null}
          {meta.plannedPhase ? (
            <Badge variant="neutral">
              {t('accessPermissions.flags.planned', { phase: meta.plannedPhase })}
            </Badge>
          ) : null}
        </div>
        <p className="text-sm text-muted-foreground">{t(meta.descriptionKey)}</p>
      </div>
      <dl className="flex flex-col gap-2 text-sm">
        <div className="flex flex-col gap-1">
          <dt className="font-medium">{t('accessPermissions.detail.scopeLevels')}</dt>
          <dd>{meta.scopeLevels.map((level) => t(labelKeys.scopeLevel(level))).join(', ')}</dd>
        </div>
        <div className="flex flex-col gap-1">
          <dt className="font-medium">{t('accessPermissions.detail.heldBy')}</dt>
          <dd>
            <ul className="flex flex-wrap gap-x-4 gap-y-1.5">
              {holders.roles.map(({ role, cell }) => (
                <li key={role} className="flex items-center gap-1.5">
                  <span>{t(labelKeys.role(role))}</span>
                  <ScopeGlyphForCell cell={cell} />
                </li>
              ))}
              {holders.memberTypes.map(({ column, cell }) => (
                <li key={column} className="flex items-center gap-1.5">
                  <span>{t(`accessPermissions.memberColumns.${column}`)}</span>
                  <ScopeGlyphForCell cell={cell} />
                </li>
              ))}
            </ul>
          </dd>
        </div>
      </dl>
      {special && canAccessRoute(subject, 'adminRoles') ? (
        <Link
          to={`${paths.adminSection('roles')}?tab=special`}
          className="w-fit text-sm font-medium underline underline-offset-2 focus-ring"
        >
          {t('accessPermissions.detail.specialLink')}
        </Link>
      ) : null}
    </li>
  );
}
