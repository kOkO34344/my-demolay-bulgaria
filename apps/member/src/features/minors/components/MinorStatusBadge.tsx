import {
  CircleCheckIcon,
  ClockIcon,
  HourglassIcon,
  XCircleIcon,
  type LucideIcon,
} from 'lucide-react';
import { useTranslation } from 'react-i18next';

import { Badge } from '@/components/ui/badge';
import type { MinorReviewStatus } from '@/domain/types/people';
import { labelKeys } from '@/i18n/labels';

const STYLES: Record<
  MinorReviewStatus,
  { variant: 'success' | 'info' | 'warning' | 'neutral'; icon: LucideIcon }
> = {
  waiting_parent: { variant: 'warning', icon: HourglassIcon },
  waiting_consent: { variant: 'warning', icon: ClockIcon },
  ready: { variant: 'info', icon: CircleCheckIcon },
  approved: { variant: 'success', icon: CircleCheckIcon },
  rejected: { variant: 'neutral', icon: XCircleIcon },
};

/** The review status as text with an icon, never colour alone (the same badge as the claim state). */
export function MinorStatusBadge({ status }: { status: MinorReviewStatus }) {
  const { t } = useTranslation();
  const style = STYLES[status];
  const Icon = style.icon;
  return (
    <Badge variant={style.variant} data-minor-status={status}>
      <Icon aria-hidden="true" />
      {t(labelKeys.minorReviewStatus(status))}
    </Badge>
  );
}
