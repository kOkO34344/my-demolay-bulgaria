import { useForm, type Resolver } from 'react-hook-form';
import { useTranslation } from 'react-i18next';

import { applyServerErrors, FormErrorAlert, TextField } from '@/components/common';
import { Button } from '@/components/ui/button';
import { Form } from '@/components/ui/form';
import { Spinner } from '@/components/ui/spinner';
import { errorMessageKey } from '@/data/errors';
import { useConfirmBirthDate } from '@/data/hooks';
import type { MyPersonRecord } from '@/domain/types/people';
import { birthDateProblem } from '@/features/claim/claimForm';
import { toSofiaDateKey } from '@/i18n/public';
import { clock } from '@/lib/clock';

interface Values {
  birthDate: string;
}

const resolver: Resolver<Values> = (values) => {
  const problem = birthDateProblem(values.birthDate, clock.now());
  if (!problem) return { values, errors: {} };
  return {
    values: {},
    errors: Object.fromEntries([['birthDate', { type: 'validate', message: problem }]]),
  };
};

/**
 * Shown only when the date on file is uncertain (eScribe and the dues ledger give different dates).
 * The date on file is filled in: the person confirms it as it is or corrects it, then continues.
 */
export function ConfirmBirthDate({
  record,
  onDone,
}: {
  record: MyPersonRecord;
  onDone: () => void;
}) {
  const { t } = useTranslation();
  const confirm = useConfirmBirthDate();
  const form = useForm<Values>({ defaultValues: { birthDate: record.birthDate ?? '' }, resolver });

  const submit = form.handleSubmit(async ({ birthDate }) => {
    try {
      await confirm.mutateAsync(birthDate.trim());
      onDone();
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
        <p className="text-muted-foreground">{t('welcome.birthcheck.intro')}</p>
        <FormErrorAlert message={form.formState.errors.root?.message} />
        <TextField
          control={form.control}
          name="birthDate"
          label={t('welcome.birthcheck.label')}
          description={t('welcome.birthcheck.hint')}
          required
          inputProps={{ type: 'date', autoComplete: 'bday', max: toSofiaDateKey(clock.now()) }}
        />
        <div>
          <Button type="submit" disabled={confirm.isPending}>
            {confirm.isPending ? <Spinner /> : null}
            {t('welcome.birthcheck.confirm')}
          </Button>
        </div>
      </form>
    </Form>
  );
}
