import { useTranslation } from 'react-i18next';

import { cn } from '@/lib/utils';

import type { HeadingInfo } from '../markdownParse';

/** Documents with fewer headings than this have no table of contents. */
export const TOC_MIN_HEADINGS = 3;

export interface DocumentTocProps {
  headings: HeadingInfo[];
  className?: string;
}

/** A labelled `<nav>` built from the headings (levels 1 to 3). Renders nothing for short documents. */
export function DocumentToc({ headings, className }: DocumentTocProps) {
  const { t } = useTranslation();
  if (headings.length < TOC_MIN_HEADINGS) return null;
  const entries = headings.filter((heading) => heading.level <= 3);
  return (
    <nav aria-label={t('legal.toc.label')} className={cn('print:hidden', className)}>
      <ol className="space-y-1 text-sm">
        {entries.map((heading) => (
          <li
            key={heading.id}
            className={cn(heading.level === 2 && 'ps-4', heading.level === 3 && 'ps-8')}
          >
            <a
              href={`#${heading.id}`}
              className="inline-flex min-h-11 items-center underline underline-offset-2"
            >
              {heading.text}
            </a>
          </li>
        ))}
      </ol>
    </nav>
  );
}
