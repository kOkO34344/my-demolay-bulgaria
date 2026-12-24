import { useTranslation } from 'react-i18next';
import { Link } from 'react-router';

import { cn } from '@/lib/utils';

import { readLegalContacts, type LegalContacts } from '../legalContact';
import { DEFAULT_LEGAL_PATHS, type LegalPaths } from '../legalPaths';
import { LegalLinks } from './LegalLinks';

export interface LegalFooterProps {
  paths?: LegalPaths;
  /** Defaults to the deployment configuration (VITE_LEGAL_*_CONTACT). */
  contacts?: LegalContacts;
  className?: string;
}

/**
 * "Privacy · Terms · Youth protection · Photo consent · Parent consent" and the privacy contact.
 * The address comes from deployment configuration, never from code or text. Mobile first: it wraps,
 * and every target is 44 px high.
 */
export function LegalFooter({
  paths = DEFAULT_LEGAL_PATHS,
  contacts = readLegalContacts(),
  className,
}: LegalFooterProps) {
  const { t } = useTranslation();
  return (
    <footer
      className={cn(
        'px-4 py-3 text-sm text-muted-foreground sm:px-6 print:hidden',
        'pb-[max(0.75rem,env(safe-area-inset-bottom))]',
        className,
      )}
    >
      <nav aria-label={t('legal.footer.label')} className="mx-auto w-full max-w-5xl">
        <LegalLinks paths={paths} labels="short" />
        <p className="mt-1 flex flex-wrap items-center gap-x-2">
          {contacts.privacy ? (
            <>
              <span>{t('legal.footer.contact')}</span>
              <a
                href={`mailto:${contacts.privacy}`}
                className="inline-flex min-h-11 items-center underline underline-offset-2"
              >
                {contacts.privacy}
              </a>
            </>
          ) : (
            <Link
              to={paths.document('privacy')}
              className="inline-flex min-h-11 items-center underline underline-offset-2"
            >
              {t('legal.footer.contactFallback')}
            </Link>
          )}
        </p>
      </nav>
    </footer>
  );
}
