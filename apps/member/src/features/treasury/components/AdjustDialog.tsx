import { useId, useRef, useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';

import { FormErrorAlert, ResponsiveDialog } from '@/components/common';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { errorMessageKey } from '@/data/errors';
import { useAdjust } from '@/data/hooks';
import type { ID } from '@/domain';
import { NOTE_MAX, parseEuroToCents } from '@/domain/schemas/dues';
import { ADJUSTMENT_KINDS, type AdjustmentKind, type Ledger } from '@/domain/types/dues';

import { describedBy, SELECT_CLASS } from '../lib/fieldProps';
import { Field } from './Field';

const ADJUST_REASONS = [
  'hardship',
  'board_decision',
  'recording_error',
  'age_out',
  'duplicate_payment',
  'other',
] as const;

/**
 * A waiver, correction, write-off or refund (national `payment.record` only). Waivers and write-offs lower what is owed,
 * a refund raises it (money went back), a correction goes either way. The reason is a code, the note is optional.
 */
export function AdjustDialog({
  open,
  onOpenChange,
  person,
  name,
  hasLegacy,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  person: ID;
  name: string;
  hasLegacy: boolean;
}) {
  const { t } = useTranslation();
  return (
    <ResponsiveDialog
      open={open}
      onOpenChange={onOpenChange}
      title={t('treasury.adjust.title', { name })}
      description={t('treasury.adjust.description')}
    >
      {open && (
        <AdjustForm person={person} hasLegacy={hasLegacy} onDone={() => onOpenChange(false)} />
      )}
    </ResponsiveDialog>
  );
}

function AdjustForm({
  person,
  hasLegacy,
  onDone,
}: {
  person: ID;
  hasLegacy: boolean;
  onDone: () => void;
}) {
  const { t } = useTranslation();
  const adjust = useAdjust();
  const base = useId();
  const [kind, setKind] = useState<AdjustmentKind>('waiver');
  const [ledger, setLedger] = useState<Ledger>('current');
  const [direction, setDirection] = useState<'lower' | 'raise'>('lower');
  const [amount, setAmount] = useState('');
  const [reason, setReason] = useState<(typeof ADJUST_REASONS)[number]>('hardship');
  const [note, setNote] = useState('');
  const [amountError, setAmountError] = useState<string | null>(null);
  const [formError, setFormError] = useState<string | null>(null);
  const amountRef = useRef<HTMLInputElement>(null);

  const sign =
    kind === 'refund' ? 1 : kind === 'correction' ? (direction === 'raise' ? 1 : -1) : -1;

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    setFormError(null);
    const cents = parseEuroToCents(amount);
    if (cents === null || cents <= 0) {
      setAmountError(t('dues.errors.badAmount'));
      amountRef.current?.focus();
      return;
    }
    setAmountError(null);
    try {
      await adjust.mutateAsync({
        person,
        ledger,
        kind,
        deltaCents: sign * cents,
        reasonCode: reason,
        note: note.trim() || null,
      });
      toast.success(t('treasury.adjust.done'));
      onDone();
    } catch (error) {
      const { key, params } = errorMessageKey(error);
      setFormError(t(key, params));
    }
  };

  return (
    <form noValidate onSubmit={(e) => void submit(e)} className="flex flex-col gap-4">
      <FormErrorAlert message={formError} />
      <div className="grid gap-4 sm:grid-cols-2">
        <Field id={`${base}-kind`} label={t('treasury.adjust.kind')}>
          <select
            id={`${base}-kind`}
            className={SELECT_CLASS}
            value={kind}
            onChange={(e) => setKind(e.target.value as AdjustmentKind)}
          >
            {ADJUSTMENT_KINDS.map((k) => (
              <option key={k} value={k}>
                {t(`dues.adjustKind.${k}`)}
              </option>
            ))}
          </select>
        </Field>
        <Field id={`${base}-ledger`} label={t('treasury.record.ledger')}>
          <select
            id={`${base}-ledger`}
            className={SELECT_CLASS}
            value={ledger}
            onChange={(e) => setLedger(e.target.value as Ledger)}
          >
            <option value="current">{t('dues.ledger.current')}</option>
            {hasLegacy && <option value="legacy">{t('dues.ledger.legacy')}</option>}
          </select>
        </Field>
        {kind === 'correction' && (
          <Field id={`${base}-direction`} label={t('treasury.adjust.direction')}>
            <select
              id={`${base}-direction`}
              className={SELECT_CLASS}
              value={direction}
              onChange={(e) => setDirection(e.target.value as 'lower' | 'raise')}
            >
              <option value="lower">{t('treasury.adjust.lower')}</option>
              <option value="raise">{t('treasury.adjust.raise')}</option>
            </select>
          </Field>
        )}
        <Field
          id={`${base}-amount`}
          label={t('treasury.record.amount')}
          hint={t(sign < 0 ? 'treasury.adjust.lowersHint' : 'treasury.adjust.raisesHint')}
          error={amountError}
        >
          <Input
            id={`${base}-amount`}
            ref={amountRef}
            inputMode="decimal"
            value={amount}
            autoComplete="off"
            aria-invalid={!!amountError}
            aria-describedby={describedBy(`${base}-amount`, true, amountError)}
            onChange={(e) => setAmount(e.target.value)}
          />
        </Field>
        <Field id={`${base}-reason`} label={t('treasury.adjust.reason')}>
          <select
            id={`${base}-reason`}
            className={SELECT_CLASS}
            value={reason}
            onChange={(e) => setReason(e.target.value as (typeof ADJUST_REASONS)[number])}
          >
            {ADJUST_REASONS.map((r) => (
              <option key={r} value={r}>
                {t(`treasury.adjust.reasons.${r}`)}
              </option>
            ))}
          </select>
        </Field>
      </div>
      <Field
        id={`${base}-note`}
        label={t('treasury.record.note')}
        hint={t('treasury.record.noteHint', { count: NOTE_MAX })}
      >
        <Textarea
          id={`${base}-note`}
          value={note}
          maxLength={NOTE_MAX}
          rows={2}
          aria-describedby={`${base}-note-hint`}
          onChange={(e) => setNote(e.target.value)}
        />
      </Field>
      <div className="flex flex-wrap justify-end gap-2">
        <Button type="button" variant="outline" onClick={onDone}>
          {t('common.actions.cancel')}
        </Button>
        <Button type="submit" disabled={adjust.isPending}>
          {adjust.isPending ? t('treasury.adjust.saving') : t('treasury.adjust.submit')}
        </Button>
      </div>
    </form>
  );
}
