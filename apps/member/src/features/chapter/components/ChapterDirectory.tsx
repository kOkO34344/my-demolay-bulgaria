import { SearchXIcon, UsersIcon } from 'lucide-react';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';

import { EmptyState } from '@/components/common/EmptyState';
import { SearchInput } from '@/components/common/SearchInput';
import { SectionCard } from '@/components/common/Section';
import { Button } from '@/components/ui/button';
import type { DirectoryEntry } from '@/domain';

import { matchesDirectoryQuery } from '../directoryQuery';
import { DirectoryPerson } from './DirectoryPerson';

export function ChapterDirectory({ entries }: { entries: DirectoryEntry[] }) {
  const { t } = useTranslation();
  const [query, setQuery] = useState('');
  const shown = entries.filter((entry) => matchesDirectoryQuery(entry, query));

  return (
    <SectionCard
      title={t('chapter.directory.title')}
      description={t('chapter.directory.description')}
    >
      <div className="flex flex-col gap-3">
        {entries.length > 0 ? (
          <SearchInput
            label={t('chapter.directory.searchLabel')}
            placeholder={t('chapter.directory.searchPlaceholder')}
            value={query}
            onChange={setQuery}
            className="sm:w-72"
          />
        ) : null}
        <p role="status" aria-live="polite" className="text-sm text-muted-foreground">
          {t('chapter.directory.listedCount', { count: shown.length })}
        </p>
        {entries.length === 0 ? (
          <EmptyState
            variant="compact"
            icon={UsersIcon}
            title={t('chapter.directory.emptyTitle')}
            description={t('chapter.directory.emptyDescription')}
          />
        ) : shown.length === 0 ? (
          <EmptyState
            variant="compact"
            icon={SearchXIcon}
            title={t('common.states.noResultsTitle')}
            description={t('common.states.noResultsFor', { query: query.trim() })}
            action={
              <Button variant="outline" onClick={() => setQuery('')}>
                {t('common.actions.clearFilters')}
              </Button>
            }
          />
        ) : (
          <ul className="divide-y">
            {shown.map((entry) => (
              <li key={entry.id}>
                <DirectoryPerson entry={entry} />
              </li>
            ))}
          </ul>
        )}
      </div>
    </SectionCard>
  );
}
