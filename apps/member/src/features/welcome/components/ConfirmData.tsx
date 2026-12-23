import { useState } from 'react';
import { useForm } from 'react-hook-form';
import { useTranslation } from 'react-i18next';

import {
  applyServerErrors,
  FormErrorAlert,
  KeyValueList,
  TextareaField,
  useChapterName,
} from '@/components/common';
import { Button } from '@/components/ui/button';
import { Form } from '@/components/ui/form';
import { Spinner } from '@/components/ui/spinner';
import { errorMessageKey } from '@/data/errors';
import { useConfirmClaim } from '@/data/hooks';
import type { LocalizedText } from '@/domain';
import type { MyPersonRecord } from '@/domain/types/people';
import { labelKeys } from '@/i18n/labels';

const CORRECTION_MAX = 500;

interface Values {
  corrections: string;
}

function names(
  first: LocalizedText,
  middle: LocalizedText,
  last: LocalizedText,
  lang: 'en' | 'bg',
) {
  return [first[lang], middle[lang], last[lang]].filter((part) => part && part.trim()).join(' ');
}

/**
 * Step 1: the data on file, read from the member's own record. "Yes" moves on; "Something is
 * wrong" opens one free-text note (up to 500 characters) for an administrator. The note is stored
 * and never applied. The email and the DeMolay ID are not editable.
 */
export function ConfirmData({ record, onDone }: { record: MyPersonRecord; onDone: () => void }) {
  const { t } = useTranslation();
  const chapterName = useChapterName();
  const confirm = useConfirmClaim();
  const [correcting, setCorrecting] = useState(false);
  const form = useForm<Values>({ defaultValues: { corrections: record.corrections ?? '' } });

  const nameOf = (lang: 'en' | 'bg') =>
    names(record.firstName, record.middleName, record.lastName, lang);
  const address = [record.addressLine, record.postalCode, record.city, record.country]
    .filter((part) => part && part.trim())
    .join(', ');

  const sendNote = form.handleSubmit(async ({ corrections }) => {
    const note = corrections.trim();
    if (note === '') {
      form.setError('corrections', { type: 'required', message: 'validation.required' });
      form.setFocus('corrections');
      return;
    }
    try {
      await confirm.mutateAsync({ corrections: note });
      onDone();
    } catch (caught) {
      if (applyServerErrors(form, caught)) return;
      const { key, params } = errorMessageKey(caught);
      form.setError('root', { type: 'server', message: t(key, params) });
    }
  });

  return (
    <div className="flex flex-col gap-4">
      <p className="text-muted-foreground">{t('welcome.confirm.intro')}</p>
      <KeyValueList
        layout="rows"
        className="rounded-lg border bg-card p-4"
        items={[
          { id: 'nameBg', label: t('welcome.confirm.nameBg'), value: nameOf('bg') || null },
          { id: 'nameEn', label: t('welcome.confirm.nameEn'), value: nameOf('en') || null },
          { id: 'demId', label: t('welcome.confirm.demId'), value: record.demId },
          {
            id: 'chapter',
            label: t('welcome.confirm.chapter'),
            value: record.confirmFields.includes('chapter')
              ? null
              : record.chapterKind === 'at_large'
                ? t('welcome.confirm.national')
                : (chapterName(record.chapterId) ?? null),
          },
          {
            id: 'type',
            label: t('welcome.confirm.memberType'),
            value: t(labelKeys.memberType(record.memberType)),
          },
          { id: 'address', label: t('welcome.confirm.address'), value: address || null },
          { id: 'phone', label: t('welcome.confirm.phone'), value: record.phone },
          { id: 'birthDate', label: t('welcome.confirm.birthDate'), value: record.birthDate },
        ]}
      />
      <p className="text-sm text-muted-foreground">{t('welcome.confirm.fixed')}</p>
      {record.corrections && !correcting ? (
        <p className="rounded-lg border bg-muted/50 p-3 text-sm">
          {t('welcome.confirm.noteSent')} <span className="break-words">{record.corrections}</span>
        </p>
      ) : null}
      {correcting ? (
        <Form {...form}>
          <form
            noValidate
            className="flex flex-col gap-3"
            onSubmit={(event) => {
              event.preventDefault();
              void sendNote();
            }}
          >
            <FormErrorAlert message={form.formState.errors.root?.message} />
            <TextareaField
              control={form.control}
              name="corrections"
              label={t('welcome.confirm.noteLabel')}
              description={t('welcome.confirm.noteHint')}
              maxLength={CORRECTION_MAX}
              rows={4}
            />
            <div className="flex flex-wrap gap-2">
              <Button type="submit" disabled={confirm.isPending}>
                {confirm.isPending ? <Spinner /> : null}
                {t('welcome.confirm.sendNote')}
              </Button>
              <Button type="button" variant="ghost" onClick={() => setCorrecting(false)}>
                {t('common.actions.cancel')}
              </Button>
            </div>
          </form>
        </Form>
      ) : (
        <div className="flex flex-wrap gap-2">
          <Button type="button" onClick={onDone}>
            {t('welcome.confirm.yes')}
          </Button>
          <Button type="button" variant="outline" onClick={() => setCorrecting(true)}>
            {t('welcome.confirm.no')}
          </Button>
        </div>
      )}
    </div>
  );
}
