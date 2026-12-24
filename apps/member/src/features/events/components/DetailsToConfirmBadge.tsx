import { CircleDashedIcon } from 'lucide-react';
import { useTranslation } from 'react-i18next';

import { Badge } from '@/components/ui/badge';

/** "Details to be confirmed" on a placeholder event, for everybody (text and icon). */
export function DetailsToConfirmBadge() {
  const { t } = useTranslation();
  return (
    <Badge variant="warning">
      <CircleDashedIcon aria-hidden="true" />
      {t('eventsOpen.badges.detailsToConfirm')}
    </Badge>
  );
}
