import {
  BanIcon,
  CircleAlertIcon,
  CircleCheckIcon,
  CircleDashedIcon,
  CircleDotIcon,
  type LucideIcon,
} from 'lucide-react';
import { useTranslation } from 'react-i18next';

import { Badge, type BadgeProps } from '@/components/ui/badge';
import type { ChargeStatus } from '@/domain/types/dues';

const STYLE: Record<
  ChargeStatus,
  { variant: NonNullable<BadgeProps['variant']>; icon: LucideIcon }
> = {
  paid: { variant: 'success', icon: CircleCheckIcon },
  partial: { variant: 'info', icon: CircleDotIcon },
  unpaid: { variant: 'neutral', icon: CircleDashedIcon },
  overdue: { variant: 'destructive', icon: CircleAlertIcon },
  void: { variant: 'outline', icon: BanIcon },
};

/** A charge status as a word with an icon, never by colour alone. */
export function ChargeStatusBadge({ status }: { status: ChargeStatus }) {
  const { t } = useTranslation();
  const { variant, icon: Icon } = STYLE[status];
  return (
    <Badge variant={variant}>
      <Icon aria-hidden="true" />
      {t(`dues.status.${status}`)}
    </Badge>
  );
}
