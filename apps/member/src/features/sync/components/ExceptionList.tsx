import { useTranslation } from 'react-i18next';

import { Badge } from '@/components/ui/badge';
import type { SyncException } from '@/domain';
import { labelKeys, useLocalized } from '@/i18n/public';

/** Exceptions of one import: kind, external reference and the bilingual detail. */
export function ExceptionList({
  exceptions,
  emptyText,
}: {
  exceptions: readonly SyncException[];
  emptyText: string;
}) {
  const { t } = useTranslation();
  const { text, lang } = useLocalized();
  if (exceptions.length === 0) return <p className="text-sm text-muted-foreground">{emptyText}</p>;
  return (
    <ul className="flex flex-col divide-y rounded-lg border">
      {exceptions.map((exception) => (
        <li key={exception.id} className="flex flex-col gap-1 p-3 text-sm">
          <div className="flex flex-wrap items-center gap-2">
            <Badge variant="warning">{t(labelKeys.syncExceptionKind(exception.kind))}</Badge>
            <span className="font-mono text-xs">{exception.externalRef}</span>
          </div>
          <p lang={lang}>{text(exception.details)}</p>
        </li>
      ))}
    </ul>
  );
}
