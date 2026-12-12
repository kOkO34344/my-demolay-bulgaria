import { useTranslation } from 'react-i18next';

import { UserAvatar } from '@/components/common/UserAvatar';
import { Badge } from '@/components/ui/badge';
import type { DirectoryEntry } from '@/domain';
import { useLocalized } from '@/i18n/public';

/** One person: avatar or initials, name, position and a text "Leader" badge. No contact action. */
export function DirectoryPerson({ entry }: { entry: DirectoryEntry }) {
  const { t } = useTranslation();
  const { text } = useLocalized();
  return (
    <div className="flex min-h-11 items-center gap-3 py-2">
      <UserAvatar name={entry.displayName} seed={entry.id} src={entry.avatarUrl} size="md" />
      <div className="flex min-w-0 flex-1 flex-col">
        <span className="font-medium break-words">{text(entry.displayName)}</span>
        <span className="text-sm break-words text-muted-foreground">
          {entry.position ? text(entry.position) : t('chapter.directory.noPosition')}
        </span>
      </div>
      {entry.isLeader ? (
        <Badge variant="neutral">{t('chapter.directory.leaderBadge')}</Badge>
      ) : null}
    </div>
  );
}
