import { useTranslation } from 'react-i18next';
import { Link } from 'react-router';

import { cn } from '@/lib/utils';

import { LEGAL_SLUGS } from '../legalContent';
import { DEFAULT_LEGAL_PATHS, type LegalPaths } from '../legalPaths';

export interface LegalLinksProps {
  paths?: LegalPaths;
  /** 'short' for the footer, 'full' (the document titles) for the consent box and the profile. */
  labels?: 'short' | 'full';
  /** Open each document in a new tab (the consent box: the form keeps what was typed). */
  openInNewTab?: boolean;
  className?: string;
}

/** The five links, in the fixed order. Reused by the footer, the consent box and the profile. */
export function LegalLinks({
  paths = DEFAULT_LEGAL_PATHS,
  labels = 'full',
  openInNewTab = false,
  className,
}: LegalLinksProps) {
  const { t } = useTranslation();
  const linkClass =
    'inline-flex min-h-11 items-center px-1 underline underline-offset-2 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none';
  return (
    <ul
      aria-label={t('legal.links.label')}
      className={cn('flex flex-wrap gap-x-4 gap-y-1', className)}
    >
      {LEGAL_SLUGS.map((slug) => {
        const text = t(`legal.documents.${slug}.${labels === 'short' ? 'short' : 'title'}`);
        return (
          <li key={slug}>
            {openInNewTab ? (
              <a
                href={paths.document(slug)}
                target="_blank"
                rel="noopener noreferrer"
                className={linkClass}
              >
                {text}
              </a>
            ) : (
              <Link to={paths.document(slug)} className={linkClass}>
                {text}
              </Link>
            )}
          </li>
        );
      })}
    </ul>
  );
}
