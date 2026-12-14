import { useTranslation } from 'react-i18next';

import { SectionCard } from '@/components/common';

import { REGISTRY_COLUMNS } from '../lib/template';

const REQUIRED = new Set(['dem_id', 'first_name', 'last_name', 'birth_date', 'chapter_code']);

/** "How the file must look": the columns, the date formats and the privacy notes. */
export function ColumnsHelp() {
  const { t } = useTranslation();
  return (
    <SectionCard
      title={t('registryImport.columns.title')}
      description={t('registryImport.columns.intro')}
      headingLevel={3}
    >
      <ul
        className="flex flex-col gap-1.5 text-sm"
        aria-label={t('registryImport.columns.listLabel')}
      >
        {REGISTRY_COLUMNS.map((column) => (
          <li key={column} className="flex flex-wrap items-baseline gap-x-2">
            <code className="rounded bg-muted px-1.5 py-0.5 text-xs">{column}</code>
            <span className="text-muted-foreground">
              {REQUIRED.has(column)
                ? t('registryImport.columns.required')
                : t('registryImport.columns.optional')}
              {' · '}
              {t(`registryImport.columns.items.${column}`)}
            </span>
          </li>
        ))}
      </ul>
      <ul className="mt-4 flex list-disc flex-col gap-1.5 pl-5 text-sm text-muted-foreground">
        <li>{t('registryImport.columns.dates')}</li>
        <li>{t('registryImport.columns.delimiters')}</li>
        <li>{t('registryImport.columns.privacy')}</li>
        <li>{t('registryImport.columns.filename')}</li>
        <li>{t('registryImport.columns.contact')}</li>
      </ul>
    </SectionCard>
  );
}
