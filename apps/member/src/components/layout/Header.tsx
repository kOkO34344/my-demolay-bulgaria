import { ChevronRightIcon, SearchIcon } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useLocation, useNavigate } from 'react-router';

import { matchAppRoute } from '@/app/routes';
import { LanguageToggle } from '@/components/common/LanguageToggle';
import { ThemeToggle } from '@/components/common/ThemeToggle';
import { Button } from '@/components/ui/button';
import { SearchForm } from '@/features/search/components/SearchForm';
import { BREAKPOINTS, useMediaQuery } from '@/lib/hooks';
import { paths } from '@/lib/routes';

import { DemoChip } from './DemoChip';
import { NotificationBell } from './NotificationBell';
import { SECTION_META } from './sections';
import { UserMenu } from './UserMenu';

/** Section › page trail for the current route (the page's own <h1> carries the full title). */
function HeaderBreadcrumb() {
  const { t } = useTranslation();
  const location = useLocation();
  const route = matchAppRoute(location.pathname);
  const section = route.section ? SECTION_META[route.section] : null;
  const pageLabel = t(route.titleKey);
  const sectionLabel = section ? t(section.labelKey) : null;
  const showSectionLink = section && section.labelKey !== route.titleKey;

  return (
    <nav aria-label={t('common.a11y.breadcrumb')} className="min-w-0">
      <ol className="flex min-w-0 items-center gap-1.5 text-sm">
        {showSectionLink && sectionLabel ? (
          <>
            <li className="min-w-0 shrink">
              <Link
                to={section.path}
                className="block truncate rounded-sm text-muted-foreground underline-offset-4 focus-ring hover:text-foreground hover:underline"
              >
                {sectionLabel}
              </Link>
            </li>
            <li aria-hidden="true" className="flex text-muted-foreground">
              <ChevronRightIcon className="size-3.5" />
            </li>
          </>
        ) : null}
        <li className="min-w-0 truncate font-semibold text-foreground" aria-current="page">
          {pageLabel}
        </li>
      </ol>
    </nav>
  );
}

/**
 * Global search entry: the full field from lg (1024 px) up; below that an icon button that expands
 * the labelled field (Escape, or leaving it empty, collapses it and returns focus to the button).
 * Not shown on the search page itself, which has its own form.
 */
function HeaderSearch() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const isWide = useMediaQuery(`(min-width: ${BREAKPOINTS.lg}px)`);
  const [expanded, setExpanded] = useState(false);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const fieldRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (expanded) fieldRef.current?.focus();
  }, [expanded]);

  const submit = (q: string) => {
    setExpanded(false);
    void navigate(paths.search({ q }));
  };

  if (isWide) {
    return (
      <SearchForm
        onSearch={submit}
        landmarkLabel={t('search.landmark.header')}
        label={t('search.form.label')}
        className="w-72 xl:w-96"
      />
    );
  }

  const collapse = () => {
    setExpanded(false);
    window.setTimeout(() => buttonRef.current?.focus(), 0);
  };

  if (!expanded) {
    return (
      <Button
        ref={buttonRef}
        type="button"
        variant="ghost"
        size="icon"
        aria-label={t('search.form.openHeader')}
        aria-expanded={false}
        onClick={() => setExpanded(true)}
      >
        <SearchIcon aria-hidden="true" />
      </Button>
    );
  }
  return (
    <SearchForm
      onSearch={submit}
      landmarkLabel={t('search.landmark.header')}
      label={t('search.form.label')}
      inputRef={fieldRef}
      onEscape={collapse}
      onFieldBlur={(event, draft) => {
        const next = event.relatedTarget;
        const insideForm = next instanceof Node && event.currentTarget.form?.contains(next);
        if (!insideForm && draft.trim() === '') setExpanded(false);
      }}
      className="w-56 sm:w-64"
    />
  );
}

/**
 * Compact desktop/tablet header (md+): breadcrumb on the left; demo chip (tablet only — the sidebar
 * has the full demo panel on lg+), EN | BG, theme, notifications and account menu on the right.
 */
export function Header() {
  const onSearchPage = useLocation().pathname === paths.search();
  return (
    <header
      className="sticky top-0 z-20 hidden h-14 items-center gap-4 border-b bg-header px-4 md:flex lg:px-8"
      data-slot="app-header"
    >
      <div className="min-w-0 flex-1">
        <HeaderBreadcrumb />
      </div>
      <div className="flex shrink-0 items-center gap-1.5 lg:gap-2">
        {onSearchPage ? null : <HeaderSearch />}
        <DemoChip className="lg:hidden" />
        <LanguageToggle />
        <ThemeToggle />
        <NotificationBell />
        <UserMenu />
      </div>
    </header>
  );
}
