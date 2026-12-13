import { SearchIcon } from 'lucide-react';
import {
  useEffect,
  useId,
  useRef,
  useState,
  type FocusEvent,
  type KeyboardEvent,
  type Ref,
} from 'react';
import { useTranslation } from 'react-i18next';

import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';

import { cleanQuery, MAX_QUERY_LENGTH, normalizeQuery } from '../searchQuery';

export interface SearchFormProps {
  /** Committed query (e.g. from `?q=`). External changes sync into the field. */
  value?: string;
  /** Called with the cleaned query on submit (Enter or the button), only when it is long enough. */
  onSearch: (query: string) => void;
  /** Called with the cleaned draft after `liveDelayMs` of no typing (the search page only). */
  onDraftChange?: (query: string) => void;
  liveDelayMs?: number;
  /** Accessible name of the `role="search"` landmark (one per surface, so landmarks stay unique). */
  landmarkLabel: string;
  /** Visible or screen-reader label of the field. */
  label: string;
  showLabel?: boolean;
  inputRef?: Ref<HTMLInputElement>;
  onEscape?: () => void;
  onFieldBlur?: (event: FocusEvent<HTMLInputElement>, draft: string) => void;
  className?: string;
}

/**
 * The one search form (`role="search"`) used by the header, the More page and the search page: a
 * labelled field, a submit button and an inline hint when the text is too short. It never navigates
 * itself; the surface decides what a submitted query does.
 */
export function SearchForm({
  value = '',
  onSearch,
  onDraftChange,
  liveDelayMs = 300,
  landmarkLabel,
  label,
  showLabel = false,
  inputRef,
  onEscape,
  onFieldBlur,
  className,
}: SearchFormProps) {
  const { t } = useTranslation();
  const inputId = useId();
  const hintId = useId();

  const [draft, setDraft] = useState(value);
  const [lastExternal, setLastExternal] = useState(value);
  const [lastEmitted, setLastEmitted] = useState(cleanQuery(value));
  const [tooShort, setTooShort] = useState(false);
  const onDraftChangeRef = useRef(onDraftChange);
  useEffect(() => {
    onDraftChangeRef.current = onDraftChange;
  });

  // Adopt outside changes (Back button, another surface) without clobbering what was just typed.
  if (value !== lastExternal) {
    setLastExternal(value);
    if (cleanQuery(value) !== lastEmitted) {
      setDraft(value);
      setLastEmitted(cleanQuery(value));
      setTooShort(false);
    }
  }

  useEffect(() => {
    if (!onDraftChangeRef.current) return;
    const cleaned = cleanQuery(draft);
    if (cleaned === lastEmitted) return;
    const timer = window.setTimeout(() => {
      setLastEmitted(cleaned);
      onDraftChangeRef.current?.(cleaned);
    }, liveDelayMs);
    return () => window.clearTimeout(timer);
  }, [draft, lastEmitted, liveDelayMs]);

  const submit = () => {
    const query = normalizeQuery(draft);
    if (!query) {
      setTooShort(true);
      return;
    }
    setTooShort(false);
    setLastEmitted(query);
    onSearch(query);
  };

  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === 'Escape' && onEscape) {
      event.preventDefault();
      onEscape();
    }
  };

  return (
    <form
      role="search"
      aria-label={landmarkLabel}
      onSubmit={(event) => {
        event.preventDefault();
        submit();
      }}
      className={cn('flex min-w-0 flex-col gap-1.5', className)}
    >
      <label htmlFor={inputId} className={cn(showLabel ? 'text-sm font-medium' : 'sr-only')}>
        {label}
      </label>
      <div className="flex min-w-0 items-center gap-2">
        <div className="relative min-w-0 flex-1">
          <SearchIcon
            aria-hidden="true"
            className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground"
          />
          <input
            ref={inputRef}
            id={inputId}
            type="search"
            value={draft}
            maxLength={MAX_QUERY_LENGTH * 2}
            placeholder={t('search.form.placeholder')}
            autoComplete="off"
            spellCheck={false}
            enterKeyHint="search"
            aria-invalid={tooShort || undefined}
            aria-describedby={tooShort ? hintId : undefined}
            onChange={(event) => {
              setDraft(event.target.value);
              setTooShort(false);
            }}
            onKeyDown={onKeyDown}
            onBlur={(event) => onFieldBlur?.(event, draft)}
            className="h-9 w-full min-w-0 rounded-md border border-input bg-card pr-3 pl-9 text-base shadow-xs focus-ring transition-[border-color] outline-none placeholder:text-muted-foreground focus-visible:border-ring md:text-sm dark:bg-background/50 pointer-coarse:h-11 [&::-webkit-search-cancel-button]:appearance-none [&::-webkit-search-decoration]:appearance-none"
          />
        </div>
        <Button type="submit" variant="outline" size="default" className="shrink-0">
          {t('search.form.submit')}
        </Button>
      </div>
      {tooShort ? (
        <p id={hintId} role="alert" className="text-sm font-medium text-destructive">
          {t('search.form.tooShort')}
        </p>
      ) : null}
    </form>
  );
}
