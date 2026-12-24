import { useId, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';

import { SectionCard } from '@/components/common';
import { Button } from '@/components/ui/button';
import { Label } from '@/components/ui/label';
import { RadioGroup, RadioGroupItem } from '@/components/ui/radio-group';
import { errorMessageKey } from '@/data/errors';
import { useSetPlan } from '@/data/hooks';
import type { ID } from '@/domain';
import { periodCents } from '@/domain/rules/dues';
import { CADENCES, type Cadence, type MyDues } from '@/domain/types/dues';
import { useFormatters } from '@/i18n/public';

import { useMoney } from '../lib/money';
import { voiceOf } from '../lib/payer';

/**
 * The payment plan: monthly, quarterly or yearly, with the amount of each from the configured rates. A change applies
 * from the first month not yet charged, with monthly bridge months up to the next quarter or year (R5).
 */
export function PlanForm({ dues, person }: { dues: MyDues; person: ID | undefined }) {
  const { t } = useTranslation();
  const money = useMoney();
  const fmt = useFormatters();
  const setPlan = useSetPlan();
  const current: Cadence = dues.plan?.cadence ?? 'monthly';
  const [choice, setChoice] = useState<Cadence>(current);
  const labelId = useId();
  const voice = voiceOf(dues.payerIs);

  const save = async () => {
    try {
      const plan = await setPlan.mutateAsync({ person, cadence: choice });
      toast.success(
        t('duesPage.plan.saved', {
          cadence: t(`dues.cadence.${plan.cadence}`),
          date: fmt.monthYear(`${plan.effectiveFrom}T12:00:00Z`),
        }),
      );
    } catch (error) {
      const { key, params } = errorMessageKey(error);
      toast.error(t(key, params));
    }
  };

  return (
    <SectionCard
      title={t('duesPage.plan.title')}
      description={t('duesPage.plan.description', voice)}
    >
      <div className="flex flex-col gap-4">
        <p id={labelId} className="sr-only">
          {t('duesPage.plan.legend')}
        </p>
        <RadioGroup
          aria-labelledby={labelId}
          value={choice}
          onValueChange={(value) => setChoice(value as Cadence)}
          className="gap-2"
        >
          {CADENCES.map((cadence) => {
            const id = `${labelId}-${cadence}`;
            return (
              <div key={cadence} className="flex min-h-11 items-center gap-3">
                <RadioGroupItem id={id} value={cadence} />
                <Label htmlFor={id} className="font-normal">
                  {t('duesPage.plan.option', {
                    cadence: t(`dues.cadence.${cadence}`),
                    amount: money.eur(periodCents(dues.rates, cadence)),
                  })}
                </Label>
              </div>
            );
          })}
        </RadioGroup>
        {dues.plan && (
          <p className="text-sm text-muted-foreground">
            {t('duesPage.plan.current', {
              cadence: t(`dues.cadence.${dues.plan.cadence}`),
              date: fmt.monthYear(`${dues.plan.effectiveFrom}T12:00:00Z`),
            })}
          </p>
        )}
        <p className="text-sm">{t('duesPage.plan.bridge')}</p>
        <div>
          <Button
            type="button"
            onClick={() => void save()}
            disabled={setPlan.isPending || choice === current}
          >
            {setPlan.isPending ? t('duesPage.plan.saving') : t('duesPage.plan.save')}
          </Button>
        </div>
      </div>
    </SectionCard>
  );
}
