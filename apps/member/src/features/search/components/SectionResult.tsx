import { useTranslation } from 'react-i18next';
import { Link } from 'react-router';

import { NavIcon } from '@/components/layout/NavIcon';

import type { SectionEntry } from '../sectionIndex';

/** One section result: its name (the link) and, for administration tabs, the parent section. */
export function SectionResult({ entry }: { entry: SectionEntry }) {
  const { t } = useTranslation();
  return (
    <li className="flex min-w-0 items-center gap-3 px-4 py-3">
      <NavIcon id={entry.id} className="size-5 shrink-0 text-muted-foreground" />
      <div className="flex min-w-0 flex-col gap-0.5">
        <Link
          to={entry.path}
          className="w-fit max-w-full rounded-sm font-semibold break-words underline-offset-4 focus-ring hover:underline"
        >
          {t(entry.labelKey)}
        </Link>
        {entry.parentKey ? (
          <span className="text-sm text-muted-foreground">
            <span className="sr-only">{t('search.result.section')}: </span>
            {t(entry.parentKey)}
          </span>
        ) : null}
      </div>
    </li>
  );
}
