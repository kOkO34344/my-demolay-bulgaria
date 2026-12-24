import { useId, useRef, useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';

import { FormErrorAlert, ResponsiveDialog } from '@/components/common';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { errorMessageKey, isConflict } from '@/data/errors';
import { useDuesMembers, useRecordPayment } from '@/data/hooks';
import type { ID } from '@/domain';
import { NOTE_MAX, parseEuroToCents } from '@/domain/schemas/dues';
import { RECORDABLE_METHODS, type Ledger, type PaymentMethod } from '@/domain/types/dues';
import { toSofiaDateKey, useLocalized } from '@/i18n/public';
import { clock } from '@/lib/clock';

import { referenceToPerson } from '../lib/treasuryQuery';
import { describedBy, SELECT_CLASS } from '../lib/fieldProps';
import { Field } from './Field';

export interface RecordTarget {
  id: ID;
  name: string;
  demId: string | null;
}

export interface RecordPaymentDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** The person, when the dialog opens from a member's drawer. */
  preset?: RecordTarget | null;
  ledger?: Ledger;
}

type FieldName = 'person' | 'amount' | 'receivedOn';

/**
 * Records a bank transfer or cash payment (payment.record in scope). A pasted bank reference finds the person and the
 * ledger (`DM-…-OLD` is the old debts); a person can also be found by DeM ID or name. A possible duplicate asks for a
 * second confirmation. The note warns not to enter personal data.
 */
export function RecordPaymentDialog({
  open,
  onOpenChange,
  preset,
  ledger: presetLedger,
}: RecordPaymentDialogProps) {
  return (
    <ResponsiveDialog open={open} onOpenChange={onOpenChange} title={<RecordTitle />} size="lg">
      {open && (
        <RecordForm
          preset={preset ?? null}
          presetLedger={presetLedger ?? 'current'}
          onDone={() => onOpenChange(false)}
        />
      )}
    </ResponsiveDialog>
  );
}

function RecordTitle() {
  const { t } = useTranslation();
  return <>{t('treasury.record.title')}</>;
}

function RecordForm({
  preset,
  presetLedger,
  onDone,
}: {
  preset: RecordTarget | null;
  presetLedger: Ledger;
  onDone: () => void;
}) {
  const { t } = useTranslation();
  const { text } = useLocalized();
  const record = useRecordPayment();
  const base = useId();
  const ids = {
    reference: `${base}-reference`,
    search: `${base}-search`,
    person: `${base}-person`,
    amount: `${base}-amount`,
    receivedOn: `${base}-received`,
    method: `${base}-method`,
    ledger: `${base}-ledger`,
    note: `${base}-note`,
  };
  const today = toSofiaDateKey(clock.now());
  const [reference, setReference] = useState('');
  const [referenceHint, setReferenceHint] = useState<string | null>(null);
  const [search, setSearch] = useState('');
  const [person, setPerson] = useState<RecordTarget | null>(preset);
  const [amount, setAmount] = useState('');
  const [receivedOn, setReceivedOn] = useState(today);
  const [method, setMethod] = useState<PaymentMethod>('bank_transfer');
  const [ledger, setLedger] = useState<Ledger>(presetLedger);
  const [note, setNote] = useState('');
  const [errors, setErrors] = useState<Partial<Record<FieldName, string>>>({});
  const [duplicate, setDuplicate] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const personRef = useRef<HTMLInputElement>(null);
  const amountRef = useRef<HTMLInputElement>(null);
  const receivedOnRef = useRef<HTMLInputElement>(null);

  const query = search.trim();
  const results = useDuesMembers(
    { q: query, limit: 10 },
    { enabled: !person && query.length >= 2 },
  );

  const applyReference = (value: string) => {
    setReference(value);
    const match = referenceToPerson(value);
    if (!match) {
      setReferenceHint(value.trim() ? t('treasury.record.referenceUnknown') : null);
      return;
    }
    setReferenceHint(
      match.old ? t('treasury.record.referenceOld') : t('treasury.record.referenceFound'),
    );
    if (match.old) setLedger('legacy');
    if (!preset) {
      setPerson(null);
      setSearch(match.demId);
    }
  };

  const validate = () => {
    const next: Partial<Record<FieldName, string>> = {};
    if (!person) next.person = t('treasury.record.errors.person');
    const cents = parseEuroToCents(amount);
    if (cents === null || cents <= 0) next.amount = t('dues.errors.badAmount');
    if (!/^\d{4}-\d{2}-\d{2}$/.test(receivedOn)) next.receivedOn = t('validation.invalidDate');
    else if (receivedOn > today) next.receivedOn = t('dues.errors.futureDate');
    setErrors(next);
    const first = (['person', 'amount', 'receivedOn'] as const).find((f) => next[f]);
    const target = { person: personRef, amount: amountRef, receivedOn: receivedOnRef };
    if (first) target[first].current?.focus();
    return first ? null : cents;
  };

  const submit = async (event?: FormEvent, confirmDuplicate = false) => {
    event?.preventDefault();
    setFormError(null);
    const cents = validate();
    if (cents === null || !person) return;
    try {
      const payment = await record.mutateAsync({
        person: person.id,
        ledger,
        method,
        amountCents: cents,
        receivedOn,
        reference: reference.trim() || null,
        note: note.trim() || null,
        confirmDuplicate,
      });
      toast.success(t('treasury.record.done', { number: payment.receiptNumber ?? '' }));
      onDone();
    } catch (error) {
      if (isConflict(error) && error.reasonKey === 'dues.errors.duplicatePayment') {
        setDuplicate(true);
        return;
      }
      const { key, params } = errorMessageKey(error);
      setFormError(t(key, params));
    }
  };

  return (
    <form
      id={`${base}-form`}
      noValidate
      onSubmit={(e) => void submit(e)}
      className="flex flex-col gap-4"
    >
      <FormErrorAlert message={formError} />
      <Field
        id={ids.reference}
        label={t('treasury.record.reference')}
        hint={referenceHint ?? t('treasury.record.referenceHint')}
      >
        <Input
          id={ids.reference}
          value={reference}
          autoComplete="off"
          aria-describedby={`${ids.reference}-hint`}
          onChange={(e) => applyReference(e.target.value)}
        />
      </Field>

      {person ? (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border p-3">
          <p>
            <span className="text-sm text-muted-foreground">{t('treasury.record.person')}: </span>
            <span className="font-medium">{person.name}</span>
            {person.demId && <span className="text-muted-foreground"> · {person.demId}</span>}
          </p>
          {!preset && (
            <Button type="button" variant="outline" size="sm" onClick={() => setPerson(null)}>
              {t('treasury.record.changePerson')}
            </Button>
          )}
        </div>
      ) : (
        <Field
          id={ids.search}
          label={t('treasury.record.findPerson')}
          hint={t('treasury.record.findHint')}
          error={errors.person}
        >
          <Input
            id={ids.search}
            ref={personRef}
            value={search}
            autoComplete="off"
            aria-invalid={!!errors.person}
            aria-describedby={describedBy(ids.search, true, errors.person)}
            onChange={(e) => setSearch(e.target.value)}
          />
          {query.length >= 2 && (
            <div aria-live="polite">
              {results.data && results.data.items.length === 0 && (
                <p className="text-sm text-muted-foreground">{t('treasury.record.noMatch')}</p>
              )}
              {results.data && results.data.items.length > 0 && (
                <ul className="mt-1 flex flex-col gap-1" aria-label={t('treasury.record.matches')}>
                  {results.data.items.map((row) => (
                    <li key={row.id}>
                      <Button
                        type="button"
                        variant="outline"
                        className="h-auto min-h-11 w-full justify-start text-left whitespace-normal"
                        onClick={() =>
                          setPerson({ id: row.id, name: text(row.displayName), demId: row.demId })
                        }
                      >
                        {t('treasury.record.pick', {
                          name: text(row.displayName),
                          demId: row.demId ?? t('treasury.members.noDemId'),
                          chapter: text(row.chapterName),
                        })}
                      </Button>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          )}
        </Field>
      )}

      <div className="grid gap-4 sm:grid-cols-2">
        <Field
          id={ids.amount}
          label={t('treasury.record.amount')}
          hint={t('treasury.record.amountHint')}
          error={errors.amount}
        >
          <Input
            id={ids.amount}
            ref={amountRef}
            inputMode="decimal"
            value={amount}
            autoComplete="off"
            aria-invalid={!!errors.amount}
            aria-describedby={describedBy(ids.amount, true, errors.amount)}
            onChange={(e) => setAmount(e.target.value)}
          />
        </Field>
        <Field
          id={ids.receivedOn}
          label={t('treasury.record.receivedOn')}
          error={errors.receivedOn}
        >
          <Input
            id={ids.receivedOn}
            ref={receivedOnRef}
            type="date"
            max={today}
            value={receivedOn}
            aria-invalid={!!errors.receivedOn}
            aria-describedby={describedBy(ids.receivedOn, false, errors.receivedOn)}
            onChange={(e) => setReceivedOn(e.target.value)}
          />
        </Field>
        <Field id={ids.method} label={t('treasury.record.method')}>
          <select
            id={ids.method}
            className={SELECT_CLASS}
            value={method}
            onChange={(e) => setMethod(e.target.value as PaymentMethod)}
          >
            {RECORDABLE_METHODS.map((m) => (
              <option key={m} value={m}>
                {t(`dues.method.${m}`)}
              </option>
            ))}
          </select>
        </Field>
        <Field id={ids.ledger} label={t('treasury.record.ledger')}>
          <select
            id={ids.ledger}
            className={SELECT_CLASS}
            value={ledger}
            onChange={(e) => setLedger(e.target.value as Ledger)}
          >
            <option value="current">{t('dues.ledger.current')}</option>
            <option value="legacy">{t('dues.ledger.legacy')}</option>
          </select>
        </Field>
      </div>

      <Field
        id={ids.note}
        label={t('treasury.record.note')}
        hint={t('treasury.record.noteHint', { count: NOTE_MAX })}
      >
        <Textarea
          id={ids.note}
          value={note}
          maxLength={NOTE_MAX}
          rows={2}
          aria-describedby={`${ids.note}-hint`}
          onChange={(e) => setNote(e.target.value)}
        />
      </Field>

      {duplicate && (
        <div role="alert" className="flex flex-col gap-2 rounded-md border border-warning p-3">
          <p className="text-sm font-medium">{t('dues.errors.duplicatePayment')}</p>
          <div>
            <Button
              type="button"
              variant="outline"
              onClick={() => void submit(undefined, true)}
              disabled={record.isPending}
            >
              {t('treasury.record.recordAnyway')}
            </Button>
          </div>
        </div>
      )}

      <div className="flex flex-wrap justify-end gap-2">
        <Button type="button" variant="outline" onClick={onDone}>
          {t('common.actions.cancel')}
        </Button>
        <Button type="submit" disabled={record.isPending}>
          {record.isPending ? t('treasury.record.saving') : t('treasury.record.submit')}
        </Button>
      </div>
    </form>
  );
}
