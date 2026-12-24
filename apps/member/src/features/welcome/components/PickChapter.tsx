import { useForm, type Resolver } from 'react-hook-form';
import { useTranslation } from 'react-i18next';

import { applyServerErrors, FormErrorAlert, InfoNotice, SelectField } from '@/components/common';
import { Button } from '@/components/ui/button';
import { Form } from '@/components/ui/form';
import { Spinner } from '@/components/ui/spinner';
import { errorMessageKey } from '@/data/errors';
import { useChapterOptions, usePickChapter } from '@/data/hooks';

interface Values {
  chapterId: string;
}

const resolver: Resolver<Values> = (values) => {
  if (values.chapterId !== '') return { values, errors: {} };
  return {
    values: {},
    errors: Object.fromEntries([
      ['chapterId', { type: 'required', message: 'validation.selectOption' }],
    ]),
  };
};

/**
 * Shown only when the record has no chapter. The person picks one of the active chapters. Until
 * then the account is in the national holding chapter: no chapter page, event or member list is open.
 * There is no "later": the choice is needed to use the app.
 */
export function PickChapter({ onDone }: { onDone: () => void }) {
  const { t, i18n } = useTranslation();
  const options = useChapterOptions();
  const pick = usePickChapter();
  const form = useForm<Values>({ defaultValues: { chapterId: '' }, resolver });
  const lang = i18n.language.startsWith('bg') ? 'bg' : 'en';

  const submit = form.handleSubmit(async ({ chapterId }) => {
    try {
      await pick.mutateAsync(chapterId);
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
        <p className="text-muted-foreground">{t('welcome.chapter.intro')}</p>
        <InfoNotice tone="neutral">{t('welcome.chapter.waits')}</InfoNotice>
        <FormErrorAlert message={form.formState.errors.root?.message} />
        <SelectField
          control={form.control}
          name="chapterId"
          label={t('welcome.chapter.label')}
          placeholder={t('welcome.chapter.placeholder')}
          required
          options={(options.data ?? []).map((option) => ({
            value: option.id,
            label: option.name[lang],
          }))}
        />
        <div>
          <Button type="submit" disabled={pick.isPending || options.isPending}>
            {pick.isPending ? <Spinner /> : null}
            {t('welcome.chapter.save')}
          </Button>
        </div>
      </form>
    </Form>
  );
}
