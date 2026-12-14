import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { RoleBadge, ScopeBadge } from '@/components/common/Badges';
import { useMappingPreview } from '@/data/hooks';
import { POSITION_CODE_PATTERN } from '@/domain/schemas/access';
import { useLocalized } from '@/i18n/public';

/** Long role names wrap inside the card instead of widening the page on a phone. */
const WRAP = 'h-auto max-w-full shrink whitespace-normal text-start';

const DEBOUNCE_MS = 250;

/** The value after it has stopped changing for `delay` ms. */
function useDebounced<T>(value: T, delay: number): T {
  const [debounced, setDebounced] = useState(value);
  useEffect(() => {
    const timer = setTimeout(() => setDebounced(value), delay);
    return () => clearTimeout(timer);
  }, [value, delay]);
  return debounced;
}

/**
 * What the saved mappings do for a position code: how many active registry people hold it in the
 * chapters the viewer may read, an example scope and the mapping that currently wins. The text is
 * announced politely as it changes; the lookup waits until typing pauses.
 */
export function MappingPreview({ code }: { code: string }) {
  const { t } = useTranslation();
  const { text } = useLocalized();
  const normalised = code.trim().toUpperCase();
  const debounced = useDebounced(normalised, DEBOUNCE_MS);
  const valid = POSITION_CODE_PATTERN.test(debounced);
  const preview = useMappingPreview(valid ? debounced : null);

  let body;
  if (!valid) {
    body = <p className="text-muted-foreground">{t('accessMappings.preview.enterCode')}</p>;
  } else if (preview.isError) {
    body = <p className="text-destructive">{t('accessMappings.preview.error')}</p>;
  } else if (!preview.data) {
    body = <p className="text-muted-foreground">{t('accessMappings.preview.loading')}</p>;
  } else {
    const data = preview.data;
    const winner = data.matchedMapping;
    body = (
      <div className="flex flex-col gap-2">
        <p>{t('accessMappings.preview.holders', { count: data.affectedMemberCount })}</p>
        {winner ? (
          <p className="flex flex-wrap items-center gap-2">
            <span>
              {t('accessMappings.preview.winner', {
                title: text(winner.positionTitle),
                priority: winner.priority,
              })}
            </span>
            {winner.role ? (
              <RoleBadge role={winner.role} className={WRAP} />
            ) : (
              <span className="text-muted-foreground">{t('accessMappings.noRoleShort')}</span>
            )}
          </p>
        ) : (
          <p className="text-muted-foreground">{t('accessMappings.preview.noMapping')}</p>
        )}
        {data.exampleScope ? (
          <p className="flex flex-wrap items-center gap-2">
            <span>{t('accessMappings.preview.exampleScope')}</span>
            <ScopeBadge scope={data.exampleScope} className={WRAP} />
          </p>
        ) : null}
      </div>
    );
  }

  return (
    <section
      aria-labelledby="mapping-preview-title"
      className="flex flex-col gap-2 rounded-md border bg-muted/40 p-3 text-sm"
    >
      <h3 id="mapping-preview-title" className="font-semibold">
        {t('accessMappings.preview.title')}
      </h3>
      <div role="status" aria-live="polite">
        {body}
      </div>
    </section>
  );
}
