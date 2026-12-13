import { useTranslation } from 'react-i18next';

import type { DirectoryEntry } from '@/domain';
import { useLocalized } from '@/i18n/public';

/** A directory entry: display name and position only (the whitelist projection, no avatar). */
export function PersonResult({ entry }: { entry: DirectoryEntry }) {
  const { t } = useTranslation();
  const { text } = useLocalized();
  return (
    <li className="flex min-w-0 flex-col gap-0.5 px-4 py-3">
      <span className="font-semibold break-words">{text(entry.displayName)}</span>
      <span className="text-sm break-words text-muted-foreground">
        {entry.position ? text(entry.position) : t('chapter.directory.noPosition')}
      </span>
    </li>
  );
}
