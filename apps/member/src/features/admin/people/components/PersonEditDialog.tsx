import { useState } from 'react';
import { useForm, useFormState } from 'react-hook-form';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';

import { useCan } from '@/auth';
import { FormErrorAlert, SelectField, TextField } from '@/components/common/FormFields';
import { applyServerErrors } from '@/components/common/formErrors';
import { ErrorState } from '@/components/common/ErrorState';
import { FormSkeleton } from '@/components/common/LoadingSkeletons';
import { ResponsiveDialog } from '@/components/common/ResponsiveDialog';
import { UnsavedChangesGuard } from '@/components/common/UnsavedChangesGuard';
import { Button } from '@/components/ui/button';
import { Form } from '@/components/ui/form';
import { Spinner } from '@/components/ui/spinner';
import { errorMessageKey } from '@/data/errors';
import { useChapters, usePerson, useUpdatePerson } from '@/data/hooks';
import type { ID } from '@/domain';
import { PERSON_MEMBER_TYPES, type PersonDetail } from '@/domain/types/people';
import { labelKeys } from '@/i18n/labels';
import { useLocalized } from '@/i18n/public';

import { focusedElement } from './focusedElement';
import { makeResolver, personToForm, toPersonUpdate, type PersonFormValues } from './personForm';

export interface PersonEditDialogProps {
  personId: ID;
  onClose: () => void;
  /** Show only the email field (the "Add email" action of the No email view). */
  emailOnly?: boolean;
}

/** Edit the fields of `person_update` (`person.manage`). Mount it only while it is open. */
export function PersonEditDialog({ personId, onClose, emailOnly = false }: PersonEditDialogProps) {
  const { t } = useTranslation();
  const [opener] = useState(focusedElement);
  const query = usePerson(personId);
  if (query.data)
    return <EditBody person={query.data} onClose={onClose} opener={opener} emailOnly={emailOnly} />;
  return (
    <ResponsiveDialog
      open
      onOpenChange={(open) => !open && onClose()}
      title={t(emailOnly ? 'adminPeople.edit.addEmailTitle' : 'adminPeople.edit.title')}
      returnFocusTo={opener}
      footer={
        <Button type="button" variant="outline" onClick={onClose}>
          {t('common.actions.close')}
        </Button>
      }
    >
      {query.isError ? (
        <ErrorState
          error={query.error}
          onRetry={() => void query.refetch()}
          isRetrying={query.isRefetching}
          variant="section"
        />
      ) : (
        <FormSkeleton />
      )}
    </ResponsiveDialog>
  );
}

const FORM_ID = 'person-edit-form';

function EditBody({
  person,
  onClose,
  opener,
  emailOnly,
}: {
  person: PersonDetail;
  onClose: () => void;
  opener: HTMLElement | null;
  emailOnly: boolean;
}) {
  const { t } = useTranslation();
  const { text } = useLocalized();
  const update = useUpdatePerson();
  const canSetDemId = useCan('system.manage');
  const chapters = useChapters();
  const [initial] = useState(() => personToForm(person));
  const [resolver] = useState(() => makeResolver(initial));
  const form = useForm<PersonFormValues>({ resolver, defaultValues: initial });
  const { isDirty, errors, isSubmitting } = useFormState({ control: form.control });
  const claimed = person.claimState === 'claimed';

  const submit = form.handleSubmit(async (values) => {
    const input = toPersonUpdate(values, initial);
    if (Object.keys(input).length === 0) {
      onClose();
      return;
    }
    try {
      await update.mutateAsync({ id: person.id, input });
      toast.success(t('adminPeople.toasts.saved'));
      form.reset(values);
      onClose();
    } catch (caught) {
      if (applyServerErrors(form, caught)) return;
      const { key, params } = errorMessageKey(caught);
      form.setError('root', { type: 'server', message: t(key, params) });
    }
  });

  const text2 = (
    name: keyof PersonFormValues,
    label: string,
    extra?: { type?: string; lang?: string; inputMode?: 'tel' | 'email' },
  ) => (
    <TextField
      control={form.control}
      name={name}
      label={label}
      optional={!['firstNameEn', 'lastNameEn'].includes(name)}
      required={['firstNameEn', 'lastNameEn'].includes(name)}
      inputProps={{
        ...(extra?.type ? { type: extra.type } : {}),
        ...(extra?.lang ? { lang: extra.lang } : {}),
        ...(extra?.inputMode ? { inputMode: extra.inputMode } : {}),
        autoComplete: 'off',
      }}
    />
  );

  return (
    <ResponsiveDialog
      open
      onOpenChange={(open) => !open && onClose()}
      size="lg"
      title={t(emailOnly ? 'adminPeople.edit.addEmailTitle' : 'adminPeople.edit.title')}
      description={text(person.displayName)}
      returnFocusTo={opener}
      footer={
        <>
          <Button type="button" variant="outline" onClick={onClose}>
            {t('common.actions.cancel')}
          </Button>
          <Button type="submit" form={FORM_ID} disabled={isSubmitting}>
            {isSubmitting ? <Spinner aria-hidden="true" /> : null}
            {t('common.actions.save')}
          </Button>
        </>
      }
    >
      <Form {...form}>
        <form
          id={FORM_ID}
          noValidate
          onSubmit={(event) => {
            event.preventDefault();
            void submit();
          }}
          className="flex scroll-pb-32 flex-col gap-4"
        >
          <UnsavedChangesGuard when={isDirty && !isSubmitting} />
          <FormErrorAlert message={errors.root?.message} />
          {claimed ? (
            <p className="rounded-md border bg-muted/60 p-3 text-sm">
              {t('adminPeople.edit.claimedNote')}
            </p>
          ) : null}
          {emailOnly ? (
            text2('email', t('common.labels.email'), { type: 'email', inputMode: 'email' })
          ) : (
            <>
              <fieldset className="grid gap-3 rounded-md border p-3 sm:grid-cols-3">
                <legend className="px-1 text-sm font-semibold">
                  {t('adminPeople.edit.namesEn')}
                </legend>
                {text2('firstNameEn', t('common.labels.firstName'), { lang: 'en' })}
                {text2('middleNameEn', t('adminPeople.edit.middleName'), { lang: 'en' })}
                {text2('lastNameEn', t('common.labels.lastName'), { lang: 'en' })}
              </fieldset>
              <fieldset className="grid gap-3 rounded-md border p-3 sm:grid-cols-3">
                <legend className="px-1 text-sm font-semibold">
                  {t('adminPeople.edit.namesBg')}
                </legend>
                {text2('firstNameBg', t('common.labels.firstName'), { lang: 'bg' })}
                {text2('middleNameBg', t('adminPeople.edit.middleName'), { lang: 'bg' })}
                {text2('lastNameBg', t('common.labels.lastName'), { lang: 'bg' })}
              </fieldset>
              <div className="grid gap-3 sm:grid-cols-2">
                <SelectField
                  control={form.control}
                  name="chapterId"
                  label={t('adminPeople.columns.chapter')}
                  required
                  options={(chapters.data ?? [])
                    .filter((c) => (c.kind ?? 'chapter') === 'chapter')
                    .map((c) => ({ value: c.id, label: text(c.name) }))}
                />
                <SelectField
                  control={form.control}
                  name="memberType"
                  label={t('adminPeople.columns.type')}
                  required
                  options={PERSON_MEMBER_TYPES.map((value) => ({
                    value,
                    label: t(labelKeys.memberType(value)),
                  }))}
                />
                {text2('diStatus', t('adminPeople.edit.diStatus'))}
                {text2('advisorStatus', t('adminPeople.edit.advisorStatus'))}
                {canSetDemId ? text2('demId', t('adminPeople.columns.demId')) : null}
              </div>
              <fieldset className="grid gap-3 rounded-md border p-3 sm:grid-cols-2">
                <legend className="px-1 text-sm font-semibold">
                  {t('adminPeople.edit.contacts')}
                </legend>
                {text2('email', t('common.labels.email'), { type: 'email', inputMode: 'email' })}
                {text2('phone', t('common.labels.phone'), { type: 'tel', inputMode: 'tel' })}
                {text2('addressLine', t('common.labels.address'))}
                {text2('city', t('adminPeople.edit.city'))}
                {text2('postalCode', t('adminPeople.edit.postalCode'))}
                {text2('country', t('adminPeople.edit.country'))}
                {text2('birthDate', t('common.labels.birthDate'), { type: 'date' })}
              </fieldset>
            </>
          )}
        </form>
      </Form>
    </ResponsiveDialog>
  );
}
