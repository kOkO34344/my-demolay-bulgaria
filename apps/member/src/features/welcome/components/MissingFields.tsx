import { useForm, useWatch, type Resolver } from 'react-hook-form';
import { useTranslation } from 'react-i18next';

import { applyServerErrors, FormErrorAlert, InfoNotice, TextField } from '@/components/common';
import { Button } from '@/components/ui/button';
import { Form } from '@/components/ui/form';
import { Spinner } from '@/components/ui/spinner';
import { errorMessageKey } from '@/data/errors';
import { useConfirmClaim } from '@/data/hooks';
import { isMinor } from '@/domain/rules/people';
import type { ClaimConfirmInput, MyPersonRecord } from '@/domain/types/people';
import { birthDateProblem, parentEmailProblem } from '@/features/claim/claimForm';
import { ParentEmailField } from '@/features/claim/components/ParentEmailField';
import { clock } from '@/lib/clock';
import { toSofiaDateKey } from '@/i18n/public';

interface Values {
  birthDate: string;
  phone: string;
  addressLine: string;
  city: string;
  postalCode: string;
  parentEmail: string;
}

const EMPTY: Values = {
  birthDate: '',
  phone: '',
  addressLine: '',
  city: '',
  postalCode: '',
  parentEmail: '',
};

const PHONE = /^\+?[0-9 ()-]{7,20}$/;
const FIELD_ORDER: Array<keyof Values> = [
  'birthDate',
  'parentEmail',
  'phone',
  'addressLine',
  'city',
];

/** Whether a typed date makes the person a minor (a date that is not valid yet does not). */
function typedMinor(value: string): boolean {
  return /^\d{4}-\d{2}-\d{2}$/.test(value) && isMinor(value, clock.now());
}

function resolverFor(missing: readonly string[]): Resolver<Values> {
  return (values) => {
    const problems: Partial<Record<keyof Values, string>> = {};
    if (missing.includes('birthDate')) {
      const problem = birthDateProblem(values.birthDate, clock.now());
      if (problem) problems.birthDate = problem;
      else if (typedMinor(values.birthDate)) {
        const parent = parentEmailProblem(values.parentEmail);
        if (parent) problems.parentEmail = parent;
      }
    }
    if (missing.includes('phone')) {
      if (values.phone.trim() === '') problems.phone = 'validation.required';
      else if (!PHONE.test(values.phone.trim())) problems.phone = 'validation.invalidFormat';
    }
    if (missing.includes('address')) {
      if (values.addressLine.trim() === '' && values.city.trim() === '')
        problems.addressLine = 'validation.required';
      else if (values.city.trim() === '') problems.city = 'validation.required';
    }
    const keys = FIELD_ORDER.filter((key) => problems[key]);
    if (keys.length === 0) return { values, errors: {} };
    return {
      values: {},
      errors: Object.fromEntries(
        keys.map((key) => [key, { type: 'validate', message: problems[key] }]),
      ),
    };
  };
}

/**
 * Step 2: only what the record lacks (`missingFields`): a date of birth, a phone, an address. A date
 * that makes the person a minor asks for a parent's email; the new state comes back from the
 * repository. A date already on file is never offered here.
 */
export function MissingFields({
  record,
  onDone,
}: {
  record: MyPersonRecord;
  onDone: (record: MyPersonRecord) => void;
}) {
  const { t } = useTranslation();
  const confirm = useConfirmClaim();
  const missing = record.missingFields;
  const form = useForm<Values>({ defaultValues: EMPTY, resolver: resolverFor(missing) });
  const birthDate = useWatch({ control: form.control, name: 'birthDate' });
  const asksParent = missing.includes('birthDate') && typedMinor(birthDate);

  const submit = form.handleSubmit(async (values) => {
    const input: ClaimConfirmInput = {};
    if (missing.includes('birthDate')) input.birthDate = values.birthDate.trim();
    if (asksParent) input.parentEmail = values.parentEmail.trim();
    if (missing.includes('phone')) input.phone = values.phone.trim();
    if (missing.includes('address')) {
      input.addressLine = values.addressLine.trim() || null;
      input.city = values.city.trim() || null;
      input.postalCode = values.postalCode.trim() || null;
    }
    try {
      onDone(await confirm.mutateAsync(input));
    } catch (caught) {
      if (applyServerErrors(form, caught)) return;
      const { key, params } = errorMessageKey(caught);
      form.setError('root', { type: 'server', message: t(key, params) });
    }
  });

  return (
    <Form {...form}>
      <form
        noValidate
        className="flex max-w-xl flex-col gap-4"
        onSubmit={(event) => {
          event.preventDefault();
          void submit();
        }}
      >
        <p className="text-muted-foreground">{t('welcome.missing.intro')}</p>
        <FormErrorAlert message={form.formState.errors.root?.message} />
        {missing.includes('birthDate') ? (
          <>
            <TextField
              control={form.control}
              name="birthDate"
              label={t('welcome.missing.birthDate')}
              description={t('welcome.missing.birthDateHint')}
              required
              inputProps={{
                type: 'date',
                autoComplete: 'bday',
                max: toSofiaDateKey(clock.now()),
              }}
            />
            {asksParent ? (
              <>
                <InfoNotice>{t('welcome.missing.minorNotice')}</InfoNotice>
                <ParentEmailField control={form.control} name="parentEmail" />
              </>
            ) : null}
          </>
        ) : null}
        {missing.includes('phone') ? (
          <TextField
            control={form.control}
            name="phone"
            label={t('welcome.missing.phone')}
            required
            inputProps={{ type: 'tel', autoComplete: 'tel', inputMode: 'tel' }}
          />
        ) : null}
        {missing.includes('address') ? (
          <>
            <TextField
              control={form.control}
              name="addressLine"
              label={t('welcome.missing.addressLine')}
              required
              inputProps={{ autoComplete: 'street-address' }}
            />
            <TextField
              control={form.control}
              name="city"
              label={t('welcome.missing.city')}
              required
              inputProps={{ autoComplete: 'address-level2' }}
            />
            <TextField
              control={form.control}
              name="postalCode"
              label={t('welcome.missing.postalCode')}
              optional
              inputProps={{ autoComplete: 'postal-code' }}
            />
          </>
        ) : null}
        <div>
          <Button type="submit" disabled={confirm.isPending}>
            {confirm.isPending ? <Spinner /> : null}
            {t('welcome.actions.continue')}
          </Button>
        </div>
      </form>
    </Form>
  );
}
