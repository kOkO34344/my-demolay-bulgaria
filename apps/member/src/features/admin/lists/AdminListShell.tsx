import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';

import { Section } from '@/components/common';
import { Button } from '@/components/ui/button';

export interface AdminListShellProps {
  /** Translated h2 (the layout owns the h1). */
  title: string;
  description?: string;
  /** Right-aligned links next to the heading. */
  actions?: ReactNode;
  /** Accessible name of the filters region. */
  filtersLabel: string;
  /** The search box and selects. */
  filters: ReactNode;
  filtersActive: boolean;
  onClear: () => void;
  /** The announced result count ("40 members"); empty while loading. */
  resultCount: string;
  /** Extra block above the list (summary strip). */
  summary?: ReactNode;
  children: ReactNode;
}

/** The shared frame of the three admin lists: heading, filters row, clear button, live count. */
export function AdminListShell({
  title,
  description,
  actions,
  filtersLabel,
  filters,
  filtersActive,
  onClear,
  resultCount,
  summary,
  children,
}: AdminListShellProps) {
  const { t } = useTranslation();
  return (
    <Section title={title} description={description} actions={actions}>
      {summary}
      <search aria-label={filtersLabel} className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        {filters}
        {filtersActive ? (
          <Button variant="ghost" className="self-end justify-self-start" onClick={onClear}>
            {t('common.actions.clearFilters')}
          </Button>
        ) : null}
      </search>
      <p role="status" className="text-sm text-muted-foreground">
        {resultCount}
      </p>
      {children}
    </Section>
  );
}
