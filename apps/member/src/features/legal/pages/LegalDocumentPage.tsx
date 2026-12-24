import { useEffect, useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useLocation, useNavigate, useParams, useSearchParams } from 'react-router';

import { Button } from '@/components/ui/button';
import { isLocale, type Locale } from '@/i18n/config';
import { useDocumentTitle, useLocale } from '@/i18n/public';

import { DocumentToc } from '../components/DocumentToc';
import { LanguageSwitch } from '../components/LanguageSwitch';
import { LegalFooter } from '../components/LegalFooter';
import { VersionLine } from '../components/VersionLine';
import { readLegalContacts, type LegalContacts } from '../legalContact';
import { isLegalSlug, type LegalCatalogue } from '../legalContent';
import { DEFAULT_LEGAL_PATHS, type LegalPaths } from '../legalPaths';
import { parseMarkdown, type ParsedMarkdown } from '../markdownParse';
import { SafeMarkdown } from '../safeMarkdown';
import { useLegalCatalogue } from '../useLegalCatalogue';

export interface LegalDocumentPageProps {
  /** Tests pass fixtures; the route uses the real files. */
  catalogue?: LegalCatalogue;
  paths?: LegalPaths;
  contacts?: LegalContacts;
  /** Set false when the surrounding layout already mounts the footer. */
  withFooter?: boolean;
}

const EMPTY: ParsedMarkdown = { blocks: [], headings: [] };

/**
 * `/legal/:slug?lang=bg|en#heading`. Public. The language is the `lang` search parameter, else the
 * app language; switching it replaces the history entry and keeps the hash.
 */
export default function LegalDocumentPage({
  catalogue: override,
  paths = DEFAULT_LEGAL_PATHS,
  contacts = readLegalContacts(),
  withFooter = true,
}: LegalDocumentPageProps) {
  const { t } = useTranslation();
  const { lang: appLang } = useLocale();
  const { slug } = useParams();
  const [searchParams] = useSearchParams();
  const location = useLocation();
  const navigate = useNavigate();
  const { catalogue, failed, retry } = useLegalCatalogue(override);

  const requested = searchParams.get('lang');
  const lang: Locale = isLocale(requested) ? requested : appLang;
  const document = catalogue && isLegalSlug(slug) ? catalogue.document(slug) : null;
  const text = document?.languages[lang] ?? null;

  const parsed = useMemo(() => (text ? parseMarkdown(text.body) : EMPTY), [text]);
  useDocumentTitle(text?.title ?? t('legal.title'));

  // A hash names a heading: scroll to it once the text is on the page.
  const { hash } = location;
  useEffect(() => {
    if (hash.length < 2 || !text) return;
    let id = hash.slice(1);
    try {
      id = decodeURIComponent(id);
    } catch {
      return;
    }
    // jsdom has no scrollIntoView
    globalThis.document.getElementById(id)?.scrollIntoView?.();
  }, [hash, text]);

  const canGoBack = location.key !== 'default';
  const back = canGoBack ? (
    <Button
      type="button"
      variant="outline"
      className="min-h-11 print:hidden"
      onClick={() => void navigate(-1)}
    >
      {t('legal.page.back')}
    </Button>
  ) : (
    <Link
      to={paths.index}
      className="inline-flex min-h-11 items-center underline underline-offset-2 print:hidden"
    >
      {t('legal.page.backToIndex')}
    </Link>
  );

  const footer = withFooter ? (
    <LegalFooter paths={paths} contacts={contacts} className="px-0 sm:px-0" />
  ) : null;

  if (failed) {
    return (
      <div className="mx-auto flex w-full max-w-3xl flex-col gap-4 px-4 py-6 sm:px-6">
        <h2 className="text-2xl font-semibold">{t('legal.page.loadErrorTitle')}</h2>
        <div role="alert" className="flex flex-col items-start gap-3 rounded-lg border p-4">
          <p>{t('legal.page.loadErrorBody')}</p>
          <Button type="button" onClick={retry}>
            {t('legal.page.retry')}
          </Button>
        </div>
        {back}
        {footer}
      </div>
    );
  }

  if (!document || !text) {
    // An unknown slug (or the catalogue is not ready): a plain not-found page.
    return (
      <div className="mx-auto flex w-full max-w-3xl flex-col gap-4 px-4 py-6 sm:px-6">
        <h2 className="text-2xl font-semibold">{t('legal.page.notFoundTitle')}</h2>
        <p>{t('legal.page.notFoundBody')}</p>
        <Link
          to={paths.index}
          className="inline-flex min-h-11 items-center underline underline-offset-2"
        >
          {t('legal.page.backToIndex')}
        </Link>
        {footer}
      </div>
    );
  }

  const setLang = (next: Locale) => {
    const params = new URLSearchParams(searchParams);
    params.set('lang', next);
    void navigate({ search: `?${params.toString()}`, hash }, { replace: true });
  };

  return (
    <article className="mx-auto flex w-full max-w-3xl flex-col gap-4 px-4 py-6 sm:px-6">
      <div className="print:hidden">{back}</div>
      <header className="flex flex-col gap-2">
        <h2 lang={lang} className="text-2xl font-semibold">
          {text.title}
        </h2>
        <VersionLine
          version={text.version}
          effective={text.effective}
          lang={lang}
          className="text-sm text-muted-foreground"
        />
        <LanguageSwitch lang={lang} onChange={setLang} className="print:hidden" />
        {lang === 'en' ? (
          <p lang="en" className="text-sm text-muted-foreground">
            {t('legal.page.translationNote', { lng: 'en' })}
          </p>
        ) : null}
      </header>
      <DocumentToc headings={parsed.headings} />
      <SafeMarkdown
        source={text.body}
        parsed={parsed}
        contacts={contacts}
        contactFallback={t('legal.page.contactFallback', { lng: lang })}
        tableLabel={t('legal.page.tableLabel', { lng: lang })}
        className="text-base"
        lang={lang}
      />
      {footer}
    </article>
  );
}
