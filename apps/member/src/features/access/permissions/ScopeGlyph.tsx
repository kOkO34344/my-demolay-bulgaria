import { useTranslation } from 'react-i18next';

import type { ScopeLevel } from '@/domain';
import { labelKeys } from '@/i18n/labels';
import { cn } from '@/lib/utils';

import { scopeAbbreviation, type MatrixCell } from './permissionsView';

export interface ScopeGlyphProps {
  scope: ScopeLevel;
  nationalOnly?: boolean;
  linked?: boolean;
  className?: string;
}

/**
 * Compact scope marker for matrix cells: the abbreviation, with "national only" and "linked" marks.
 * The accessible name spells everything out, so the meaning never depends on colour or the
 * abbreviation alone.
 */
export function ScopeGlyph({ scope, nationalOnly, linked, className }: ScopeGlyphProps) {
  const { t } = useTranslation();
  const parts = [t(labelKeys.scopeLevel(scope))];
  if (nationalOnly) parts.push(t('accessPermissions.flags.nationalOnly'));
  if (linked) parts.push(t('accessPermissions.flags.linked'));
  return (
    <span
      role="img"
      aria-label={parts.join(', ')}
      className={cn(
        'inline-flex min-w-7 items-center justify-center rounded-sm border bg-secondary px-1.5 py-0.5 text-xs font-semibold text-secondary-foreground',
        className,
      )}
    >
      {t(scopeAbbreviation(scope))}
      {nationalOnly ? <sup aria-hidden="true">†</sup> : null}
      {linked ? <sup aria-hidden="true">‡</sup> : null}
    </span>
  );
}

export function ScopeGlyphForCell({ cell, className }: { cell: MatrixCell; className?: string }) {
  return (
    <ScopeGlyph
      scope={cell.scope}
      nationalOnly={cell.nationalOnly}
      linked={cell.linked}
      className={className}
    />
  );
}
