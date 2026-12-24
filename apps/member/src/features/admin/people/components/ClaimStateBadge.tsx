import {
  CircleCheckIcon,
  CircleDashedIcon,
  ClockIcon,
  SendIcon,
  type LucideIcon,
} from 'lucide-react';
import { useTranslation } from 'react-i18next';

import { Badge } from '@/components/ui/badge';
import type { ClaimState } from '@/domain/types/people';
import { labelKeys } from '@/i18n/labels';

const CLAIM_BADGES: Record<
  ClaimState,
  { variant: 'success' | 'info' | 'warning' | 'neutral'; icon: LucideIcon }
> = {
  unclaimed: { variant: 'neutral', icon: CircleDashedIcon },
  invited: { variant: 'info', icon: SendIcon },
  claimed: { variant: 'success', icon: CircleCheckIcon },
  minor_waiting: { variant: 'warning', icon: ClockIcon },
  lost: { variant: 'warning', icon: ClockIcon },
};

/** The claim state as text with an icon, never colour alone. */
export function ClaimStateBadge({ state }: { state: ClaimState }) {
  const { t } = useTranslation();
  const style = CLAIM_BADGES[state];
  const Icon = style.icon;
  return (
    <Badge variant={style.variant} data-claim-state={state}>
      <Icon aria-hidden="true" />
      {t(labelKeys.claimState(state))}
    </Badge>
  );
}
