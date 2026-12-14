import { useTranslation } from 'react-i18next';
import { Link } from 'react-router';

import { usePolicy } from '@/auth';
import { ResponsiveDialog } from '@/components/common/ResponsiveDialog';
import { Button } from '@/components/ui/button';
import type { ObligatoryDayId } from '@/domain';
import { labelKeys } from '@/i18n/labels';
import { paths } from '@/lib/routes';

/** One day in full: what it is, how a chapter marks it, and (for event planners) "Plan this day". */
export function ObligatoryDayDialog({
  day,
  open,
  onOpenChange,
}: {
  day: ObligatoryDayId;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const { t } = useTranslation();
  const policy = usePolicy();
  return (
    <ResponsiveDialog
      open={open}
      onOpenChange={onOpenChange}
      title={t(labelKeys.obligatoryDay(day))}
      description={t(`obligatoryDays.days.${day}.purpose`)}
      footer={
        <>
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            {t('common.actions.close')}
          </Button>
          {policy.canAccessRoute('eventCreate') ? (
            <Button asChild>
              <Link to={paths.eventCreate({ day })}>{t('obligatoryDays.planThisDay')}</Link>
            </Button>
          ) : null}
        </>
      }
    >
      <div className="flex flex-col gap-4 text-sm">
        <p>{t(`obligatoryDays.days.${day}.description`)}</p>
        <div className="flex flex-col gap-1">
          <h3 className="font-sans text-sm font-bold">{t('obligatoryDays.howMarkedTitle')}</h3>
          <p className="text-muted-foreground">{t('obligatoryDays.howMarked')}</p>
        </div>
      </div>
    </ResponsiveDialog>
  );
}
