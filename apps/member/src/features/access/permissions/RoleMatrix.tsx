import { useTranslation } from 'react-i18next';

import type { RoleDefinition } from '@/domain';
import { labelKeys } from '@/i18n/labels';

import {
  MEMBER_COLUMNS,
  groupedPermissions,
  matrixCells,
  memberColumnCell,
  rolesByRankDescending,
  type MatrixCell,
} from './permissionsView';
import { ScopeGlyphForCell } from './ScopeGlyph';

function Cell({ cell }: { cell: MatrixCell | null | undefined }) {
  const { t } = useTranslation();
  return (
    <td className="border-b px-2 py-1.5 text-center">
      {cell ? (
        <ScopeGlyphForCell cell={cell} />
      ) : (
        <span className="sr-only">{t('accessPermissions.matrix.no')}</span>
      )}
    </td>
  );
}

/**
 * Permissions in rows (grouped), every role in columns by rank, then the merged member-type column
 * and the parent column. Lives in a focusable, labelled scroll region so the page never scrolls
 * sideways; the first column is sticky.
 */
export function RoleMatrix({ roleDefinitions }: { roleDefinitions: readonly RoleDefinition[] }) {
  const { t } = useTranslation();
  const roles = rolesByRankDescending(roleDefinitions);
  const cells = matrixCells(roleDefinitions);
  const columnCount = 1 + roles.length + MEMBER_COLUMNS.length;
  return (
    <div className="flex flex-col gap-2">
      <div
        role="region"
        aria-label={t('accessPermissions.matrix.regionLabel')}
        // A scrollable region must be reachable by keyboard (WCAG 2.1.1).
        // eslint-disable-next-line jsx-a11y/no-noninteractive-tabindex
        tabIndex={0}
        className="relative max-h-[70vh] max-w-full overflow-auto rounded-lg border bg-card focus-ring"
      >
        <table className="w-max min-w-full border-separate border-spacing-0 text-sm">
          <caption className="sr-only">{t('accessPermissions.matrix.caption')}</caption>
          <thead>
            <tr>
              <th
                scope="col"
                className="sticky top-0 left-0 z-20 min-w-56 border-b bg-card px-3 py-2 text-left font-semibold"
              >
                {t('accessPermissions.matrix.permission')}
              </th>
              {roles.map((definition) => (
                <th
                  key={definition.role}
                  scope="col"
                  className="sticky top-0 z-10 min-w-24 border-b bg-card px-2 py-2 text-center text-xs font-semibold"
                >
                  {t(labelKeys.role(definition.role))}
                </th>
              ))}
              {MEMBER_COLUMNS.map((column) => (
                <th
                  key={column.key}
                  scope="col"
                  className="sticky top-0 z-10 min-w-28 border-b bg-card px-2 py-2 text-center text-xs font-semibold"
                >
                  {t(`accessPermissions.memberColumns.${column.key}`)}
                </th>
              ))}
            </tr>
          </thead>
          {groupedPermissions().map(({ group, permissions }) => (
            <tbody key={group}>
              <tr>
                <th
                  scope="rowgroup"
                  colSpan={columnCount}
                  className="sticky left-0 border-b bg-muted px-3 py-1.5 text-left text-xs font-semibold tracking-wide uppercase"
                >
                  {t(labelKeys.permissionGroup(group))}
                </th>
              </tr>
              {permissions.map((meta) => (
                <tr key={meta.permission}>
                  <th
                    scope="row"
                    className="sticky left-0 z-10 border-b bg-card px-3 py-1.5 text-left font-normal"
                  >
                    {t(meta.labelKey)}
                  </th>
                  {roles.map((definition) => (
                    <Cell key={definition.role} cell={cells[meta.permission][definition.role]} />
                  ))}
                  {MEMBER_COLUMNS.map((column) => (
                    <Cell key={column.key} cell={memberColumnCell(column.key, meta.permission)} />
                  ))}
                </tr>
              ))}
            </tbody>
          ))}
        </table>
      </div>
      <p className="text-xs text-muted-foreground">{t('accessPermissions.matrix.legend')}</p>
    </div>
  );
}
