import { useTranslation } from 'react-i18next';

import { EmptyState } from '@/components/common/EmptyState';
import { SectionCard } from '@/components/common/Section';
import type { DirectoryEntry } from '@/domain';

import { DirectoryPerson } from './DirectoryPerson';

export function ChapterLeaders({ leaders }: { leaders: DirectoryEntry[] }) {
  const { t } = useTranslation();
  return (
    <SectionCard title={t('chapter.leaders.title')}>
      {leaders.length === 0 ? (
        <EmptyState variant="compact" title={t('chapter.leaders.empty')} />
      ) : (
        <ul className="divide-y">
          {leaders.map((entry) => (
            <li key={entry.id}>
              <DirectoryPerson entry={entry} />
            </li>
          ))}
        </ul>
      )}
    </SectionCard>
  );
}
