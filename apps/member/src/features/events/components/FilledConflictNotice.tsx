import { CircleCheckIcon } from 'lucide-react';
import { useEffect, useRef } from 'react';
import { useTranslation } from 'react-i18next';

import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { useFormatters } from '@/i18n/public';

/**
 * "Someone else from your chapter already completed this event. Here is how it looks now." The time, never a name (an
 * officer can be a minor). Focus moves here when it appears, so a keyboard or screen reader user hears it.
 */
export function FilledConflictNotice({ filledAt }: { filledAt: string | null }) {
  const { t } = useTranslation();
  const { dateTime } = useFormatters();
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    ref.current?.focus();
  }, []);
  return (
    <Alert
      ref={ref}
      tabIndex={-1}
      role="status"
      className="outline-none focus-visible:ring-2 focus-visible:ring-ring"
    >
      <CircleCheckIcon aria-hidden="true" />
      <AlertTitle>{t('eventsOpen.conflict.alreadyFilledTitle')}</AlertTitle>
      <AlertDescription>
        <p>{t('eventsOpen.conflict.alreadyFilled')}</p>
        {filledAt ? (
          <p>{t('eventsOpen.conflict.alreadyFilledAt', { when: dateTime(filledAt) })}</p>
        ) : null}
      </AlertDescription>
    </Alert>
  );
}
