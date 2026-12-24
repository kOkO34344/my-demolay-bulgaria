import { useTranslation } from 'react-i18next';

import { useFormatters } from '@/i18n/public';

import { CONSENT_BUNDLES, type ConsentBundleKind, type LegalCatalogue } from '../legalContent';
import { DEFAULT_LEGAL_PATHS, type LegalPaths } from '../legalPaths';

export interface ConsentDocumentsProps {
  kind: ConsentBundleKind;
  /** `null` when the files did not load: the page then points to the legal documents index. */
  catalogue: LegalCatalogue | null;
  paths?: LegalPaths;
}

/**
 * The documents of one consent kind, each with its version, the date it comes into force and a
 * link. The links open in a new tab, so what has been ticked on the page is kept.
 */
export function ConsentDocuments({
  kind,
  catalogue,
  paths = DEFAULT_LEGAL_PATHS,
}: ConsentDocumentsProps) {
  const { t } = useTranslation();
  const { date, lang } = useFormatters();
  if (!catalogue) return null;
  return (
    <ul aria-label={t('legal.gate.documents.label')} className="flex flex-col gap-1 text-sm">
      {CONSENT_BUNDLES[kind].map((slug) => {
        const document = catalogue.document(slug);
        const title = document.languages[lang].title;
        return (
          <li key={slug} className="flex flex-col">
            <a
              href={paths.document(slug)}
              target="_blank"
              rel="noopener noreferrer"
              aria-label={t('legal.gate.documents.open', { title })}
              className="inline-flex min-h-11 items-center self-start font-medium text-primary underline underline-offset-4 focus-ring"
            >
              {title}
            </a>
            <span className="text-muted-foreground">
              {t('legal.gate.documents.version', {
                version: document.version,
                date: date(document.effective, 'long'),
              })}
            </span>
          </li>
        );
      })}
    </ul>
  );
}
