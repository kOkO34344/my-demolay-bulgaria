import { useId, useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';

import {
  DataTable,
  ErrorState,
  FormErrorAlert,
  KeyValueList,
  SectionCard,
  TableSkeleton,
  type DataTableColumn,
} from '@/components/common';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { errorMessageKey } from '@/data/errors';
import { useDuesSettings, useSetRates, useSetSettings } from '@/data/hooks';
import { centsToEuroText, parseEuroToCents } from '@/domain/schemas/dues';
import type { DuesRates, DuesSettings } from '@/domain/types/dues';
import { useFormatters } from '@/i18n/public';

import { useMoney } from '@/features/dues/lib/money';

import { describedBy } from '../lib/fieldProps';
import { Field } from './Field';

/** Rates, the first month, the days ahead, the reminder offsets and the reminder start date. Edited by sysadmins only. */
export function SettingsTab({ manages }: { manages: boolean }) {
  const { t } = useTranslation();
  const money = useMoney();
  const fmt = useFormatters();
  const query = useDuesSettings();

  if (query.isPending) return <TableSkeleton />;
  if (query.error) return <ErrorState error={query.error} onRetry={() => void query.refetch()} />;
  const settings = query.settings as DuesSettings;
  const rates = query.rates ?? [];

  const rateColumns: DataTableColumn<DuesRates>[] = [
    {
      id: 'from',
      header: t('treasury.settings.effectiveFrom'),
      cell: (r) => fmt.monthYear(`${r.effectiveFrom}T12:00:00Z`),
      mobile: 'title',
    },
    {
      id: 'monthly',
      header: t('dues.cadence.monthly'),
      cell: (r) => money.eur(r.monthlyCents),
      align: 'end',
    },
    {
      id: 'quarterly',
      header: t('dues.cadence.quarterly'),
      cell: (r) => money.eur(r.quarterlyCents),
      align: 'end',
    },
    {
      id: 'yearly',
      header: t('dues.cadence.yearly'),
      cell: (r) => money.eur(r.yearlyCents),
      align: 'end',
    },
  ];
  const yesNo = (value: boolean) =>
    value ? t('treasury.settings.yes') : t('treasury.settings.no');

  return (
    <div className="flex flex-col gap-6">
      {!manages && (
        <p className="text-sm text-muted-foreground">{t('treasury.settings.readOnly')}</p>
      )}
      <SectionCard title={t('treasury.settings.current')}>
        <KeyValueList
          layout="grid"
          items={[
            {
              id: 'start',
              label: t('treasury.settings.startMonth'),
              value: fmt.monthYear(`${settings.startMonth}T12:00:00Z`),
            },
            {
              id: 'ahead',
              label: t('treasury.settings.aheadDays'),
              value: fmt.number(settings.generateAheadDays),
            },
            {
              id: 'offsets',
              label: t('treasury.settings.offsets'),
              value: settings.reminderOffsets.map((o) => (o > 0 ? `+${o}` : String(o))).join(', '),
            },
            {
              id: 'remindersFrom',
              label: t('treasury.settings.remindersFrom'),
              value: settings.remindersFrom
                ? fmt.date(`${settings.remindersFrom}T12:00:00Z`)
                : t('treasury.settings.notSet'),
            },
            {
              id: 'q18',
              label: t('treasury.settings.q18'),
              value: yesNo(settings.confirmQ18Retention),
            },
            {
              id: 'q21',
              label: t('treasury.settings.q21'),
              value: yesNo(settings.confirmQ21Receipt),
            },
          ]}
        />
      </SectionCard>
      <SectionCard title={t('treasury.settings.rates')} flush>
        <DataTable
          data={rates}
          columns={rateColumns}
          getRowId={(r) => r.effectiveFrom}
          caption={t('treasury.settings.ratesCaption')}
        />
      </SectionCard>
      {manages && (
        <>
          <RatesForm latest={rates.at(-1) ?? null} />
          <SettingsForm settings={settings} />
        </>
      )}
    </div>
  );
}

function RatesForm({ latest }: { latest: DuesRates | null }) {
  const { t } = useTranslation();
  const setRates = useSetRates();
  const base = useId();
  const [month, setMonth] = useState('');
  const [values, setValues] = useState({
    monthly: latest ? centsToEuroText(latest.monthlyCents) : '',
    quarterly: latest ? centsToEuroText(latest.quarterlyCents) : '',
    yearly: latest ? centsToEuroText(latest.yearlyCents) : '',
  });
  const [error, setError] = useState<string | null>(null);

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    setError(null);
    const cents = {
      monthly: parseEuroToCents(values.monthly),
      quarterly: parseEuroToCents(values.quarterly),
      yearly: parseEuroToCents(values.yearly),
    };
    if (!/^\d{4}-\d{2}$/.test(month)) {
      setError(t('validation.invalidDate'));
      return;
    }
    if (cents.monthly === null || cents.quarterly === null || cents.yearly === null) {
      setError(t('dues.errors.badAmount'));
      return;
    }
    try {
      await setRates.mutateAsync({
        effectiveFrom: `${month}-01`,
        monthlyCents: cents.monthly,
        quarterlyCents: cents.quarterly,
        yearlyCents: cents.yearly,
      });
      toast.success(t('treasury.settings.ratesSaved'));
      setMonth('');
    } catch (e) {
      const { key, params } = errorMessageKey(e);
      setError(t(key, params));
    }
  };

  return (
    <SectionCard
      title={t('treasury.settings.newRates')}
      description={t('treasury.settings.newRatesHint')}
    >
      <form noValidate onSubmit={(e) => void submit(e)} className="flex flex-col gap-4">
        <FormErrorAlert message={error} />
        <div className="grid gap-4 sm:grid-cols-2">
          <Field id={`${base}-month`} label={t('treasury.settings.effectiveFrom')}>
            <Input
              id={`${base}-month`}
              type="month"
              value={month}
              onChange={(e) => setMonth(e.target.value)}
            />
          </Field>
          {(['monthly', 'quarterly', 'yearly'] as const).map((k) => (
            <Field
              key={k}
              id={`${base}-${k}`}
              label={t('treasury.settings.rateLabel', { cadence: t(`dues.cadence.${k}`) })}
            >
              <Input
                id={`${base}-${k}`}
                inputMode="decimal"
                value={values[k]}
                onChange={(e) => setValues((v) => ({ ...v, [k]: e.target.value }))}
              />
            </Field>
          ))}
        </div>
        <div>
          <Button type="submit" disabled={setRates.isPending}>
            {t('treasury.settings.saveRates')}
          </Button>
        </div>
      </form>
    </SectionCard>
  );
}

function SettingsForm({ settings }: { settings: DuesSettings }) {
  const { t } = useTranslation();
  const setSettings = useSetSettings();
  const base = useId();
  const [startMonth, setStartMonth] = useState(settings.startMonth.slice(0, 7));
  const [ahead, setAhead] = useState(String(settings.generateAheadDays));
  const [offsets, setOffsets] = useState(settings.reminderOffsets.join(', '));
  const [remindersFrom, setRemindersFrom] = useState(settings.remindersFrom ?? '');
  const [q18, setQ18] = useState(settings.confirmQ18Retention);
  const [q21, setQ21] = useState(settings.confirmQ21Receipt);
  const [error, setError] = useState<string | null>(null);
  const offsetsHint = `${base}-offsets`;

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    setError(null);
    const parsedOffsets = offsets
      .split(/[,;\s]+/)
      .filter(Boolean)
      .map((s) => s.replace(/[−–]/g, '-'));
    if (parsedOffsets.some((s) => !/^[+-]?\d{1,3}$/.test(s)) || !/^\d{1,2}$/.test(ahead)) {
      setError(t('validation.invalid'));
      return;
    }
    try {
      await setSettings.mutateAsync({
        startMonth: `${startMonth}-01`,
        generateAheadDays: Number(ahead),
        reminderOffsets: parsedOffsets.map(Number),
        remindersFrom: remindersFrom || null,
        confirmQ18Retention: q18,
        confirmQ21Receipt: q21,
      });
      toast.success(t('treasury.settings.saved'));
    } catch (e) {
      const { key, params } = errorMessageKey(e);
      setError(t(key, params));
    }
  };

  return (
    <SectionCard title={t('treasury.settings.edit')}>
      <form noValidate onSubmit={(e) => void submit(e)} className="flex flex-col gap-4">
        <FormErrorAlert message={error} />
        <div className="grid gap-4 sm:grid-cols-2">
          <Field id={`${base}-start`} label={t('treasury.settings.startMonth')}>
            <Input
              id={`${base}-start`}
              type="month"
              value={startMonth}
              onChange={(e) => setStartMonth(e.target.value)}
            />
          </Field>
          <Field id={`${base}-ahead`} label={t('treasury.settings.aheadDays')}>
            <Input
              id={`${base}-ahead`}
              inputMode="numeric"
              value={ahead}
              onChange={(e) => setAhead(e.target.value)}
            />
          </Field>
          <Field
            id={offsetsHint}
            label={t('treasury.settings.offsets')}
            hint={t('treasury.settings.offsetsHint')}
          >
            <Input
              id={offsetsHint}
              value={offsets}
              aria-describedby={describedBy(offsetsHint, true, null)}
              onChange={(e) => setOffsets(e.target.value)}
            />
          </Field>
          <Field
            id={`${base}-from`}
            label={t('treasury.settings.remindersFrom')}
            hint={t('treasury.settings.remindersFromHint')}
          >
            <Input
              id={`${base}-from`}
              type="date"
              value={remindersFrom}
              aria-describedby={`${base}-from-hint`}
              onChange={(e) => setRemindersFrom(e.target.value)}
            />
          </Field>
        </div>
        <div className="flex min-h-11 items-center gap-3">
          <Checkbox id={`${base}-q18`} checked={q18} onCheckedChange={(v) => setQ18(v === true)} />
          <Label htmlFor={`${base}-q18`} className="font-normal">
            {t('treasury.settings.q18')}
          </Label>
        </div>
        <div className="flex min-h-11 items-center gap-3">
          <Checkbox id={`${base}-q21`} checked={q21} onCheckedChange={(v) => setQ21(v === true)} />
          <Label htmlFor={`${base}-q21`} className="font-normal">
            {t('treasury.settings.q21')}
          </Label>
        </div>
        <div>
          <Button type="submit" disabled={setSettings.isPending}>
            {t('treasury.settings.save')}
          </Button>
        </div>
      </form>
    </SectionCard>
  );
}
