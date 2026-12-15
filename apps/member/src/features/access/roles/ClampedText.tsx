import { useState } from 'react';
import { useTranslation } from 'react-i18next';

import { Button } from '@/components/ui/button';

/** Texts up to this many characters are shown whole. */
const CLAMP_AT = 90;

/** A reason: two lines at most, with "Show more" for the rest. */
export function ClampedText({ text }: { text: string }) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  if (text.length <= CLAMP_AT) return <span className="break-words">{text}</span>;
  return (
    <span className="flex flex-col items-start gap-1">
      <span className={open ? 'break-words' : 'line-clamp-2 break-words'}>{text}</span>
      <Button
        type="button"
        variant="link"
        size="sm"
        className="h-auto p-0"
        aria-expanded={open}
        onClick={() => setOpen((value) => !value)}
      >
        {open ? t('accessRoles.row.showLess') : t('accessRoles.row.showMore')}
      </Button>
    </span>
  );
}
