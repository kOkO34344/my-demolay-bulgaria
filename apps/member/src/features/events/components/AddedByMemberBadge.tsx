import { UserRoundPlusIcon } from 'lucide-react';
import { useTranslation } from 'react-i18next';

import { Badge } from '@/components/ui/badge';

/**
 * "Added by a member": text and icon (never colour alone). It never says who: the creator is hidden from everyone but
 * themselves and the managers, and this badge reads only the flag.
 */
export function AddedByMemberBadge() {
  const { t } = useTranslation();
  return (
    <Badge variant="outline">
      <UserRoundPlusIcon aria-hidden="true" />
      {t('eventsOpen.badges.addedByMember')}
    </Badge>
  );
}
