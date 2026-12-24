import { useTranslation } from 'react-i18next';
import { Link } from 'react-router';

import { InfoNotice } from '@/components/common/InfoNotice';
import { Button } from '@/components/ui/button';
import { useDocumentTitle, useFormatters, useLocale } from '@/i18n/public';

import { LegalFooter } from '../components/LegalFooter';
import type { LegalCatalogue } from '../legalContent';
import { DEFAULT_LEGAL_PATHS, type LegalPaths } from '../legalPaths';
import type { LegalContacts } from '../legalContact';
import { useLegalCatalogue } from '../useLegalCatalogue';

export interface LegalIndexPageProps {
  /** Tests pass fixtures; the route uses the real files. */
  catalogue?: LegalCatalogue;
  paths?: LegalPaths;
  contacts?: LegalContacts;
  /** Set false when the surrounding layout already mounts the footer. */
  withFooter?: boolean;
}

/** `/legal`: the five documents in a fixed order. Public: it opens signed out and signed in. */
export default function LegalIndexPage({
  catalogue: override,
  paths = DEFAULT_LEGAL_PATHS,
  contacts,
  withFooter = true,
}: LegalIndexPageProps) {
  const { t } = useTranslation();
  const { lang } = useLocale();
  const { date } = useFormatters();
  const { catalogue, failed, retry } = useLegalCatalogue(override);
  useDocumentTitle(t('legal.title'));

  return (
    <div className="mx-auto flex w-full max-w-3xl flex-col gap-4 px-4 py-6 sm:px-6">
      <h2 className="text-2xl font-semibold">{t('legal.title')}</h2>
      <p className="text-muted-foreground">{t('legal.index.intro')}</p>
      <InfoNotice>{t('legal.index.bindingNotice')}</InfoNotice>

      {failed || !catalogue ? (
        <div role="alert" className="flex flex-col items-start gap-3 rounded-lg border p-4">
          <p className="font-semibold">{t('legal.page.loadErrorTitle')}</p>
          <p>{t('legal.page.loadErrorBody')}</p>
          <Button type="button" onClick={retry}>
            {t('legal.page.retry')}
          </Button>
        </div>
      ) : (
        <ul aria-label={t('legal.index.listLabel')} className="flex flex-col gap-3">
          {catalogue.documents.map((document) => (
            <li key={document.slug} className="rounded-lg border p-4">
              <h3 className="text-lg font-semibold">
                <Link
                  to={paths.document(document.slug)}
                  className="inline-flex min-h-11 items-center underline underline-offset-2"
                >
                  {document.languages[lang].title}
                </Link>
              </h3>
              <p className="text-sm text-muted-foreground">
                {t('legal.version.line', {
                  version: document.version,
                  date: date(document.effective, 'long'),
                })}
              </p>
              <p className="mt-1">{t(`legal.documents.${document.slug}.description`)}</p>
            </li>
          ))}
        </ul>
      )}
      {withFooter ? (
        <LegalFooter paths={paths} contacts={contacts} className="px-0 sm:px-0" />
      ) : null}
    </div>
  );
}
