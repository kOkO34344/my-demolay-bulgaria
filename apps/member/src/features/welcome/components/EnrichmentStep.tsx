import { zodResolver } from '@hookform/resolvers/zod';
import { PlusIcon, Trash2Icon } from 'lucide-react';
import { useFieldArray, useForm } from 'react-hook-form';
import { useTranslation } from 'react-i18next';
import type { z } from 'zod';

import {
  applyServerErrors,
  FormErrorAlert,
  InfoNotice,
  TextareaField,
  TextField,
} from '@/components/common';
import { FormSkeleton } from '@/components/common/LoadingSkeletons';
import { Button } from '@/components/ui/button';
import { Form } from '@/components/ui/form';
import { Spinner } from '@/components/ui/spinner';
import { errorMessageKey } from '@/data/errors';
import { useMyEnrichment, useSkipEnrichment, useSubmitEnrichment } from '@/data/hooks';
import { enrichmentInputSchema } from '@/domain/schemas/people';
import {
  ENRICHMENT_MAX_LENGTH,
  ENRICHMENT_MIN_LENGTH,
  SOCIAL_HANDLE_MAX,
  SOCIAL_MEDIA_MAX,
  type EnrichmentAnswers,
} from '@/domain/types/people';

type Values = z.input<typeof enrichmentInputSchema>;
type Parsed = z.output<typeof enrichmentInputSchema>;

const QUESTIONS = [
  'interestsText',
  'studyWorkField',
  'skillsToDevelop',
  'preferredEventType',
] as const;

function defaults(saved: EnrichmentAnswers | null): Values {
  return {
    interestsText: saved?.interestsText ?? '',
    studyWorkField: saved?.studyWorkField ?? '',
    skillsToDevelop: saved?.skillsToDevelop ?? '',
    preferredEventType: saved?.preferredEventType ?? '',
    socialMedia: saved?.socialMedia ?? [],
  };
}

function EnrichmentForm({
  saved,
  onDone,
  onLater,
}: {
  saved: EnrichmentAnswers | null;
  onDone: () => void;
  onLater: () => void;
}) {
  const { t } = useTranslation();
  const submit = useSubmitEnrichment();
  const skip = useSkipEnrichment();
  const form = useForm<Values, unknown, Parsed>({
    resolver: zodResolver(enrichmentInputSchema),
    defaultValues: defaults(saved),
  });
  const accounts = useFieldArray({ control: form.control, name: 'socialMedia' });

  const save = form.handleSubmit(async (values) => {
    try {
      await submit.mutateAsync(values);
      onDone();
    } catch (caught) {
      if (applyServerErrors(form, caught)) return;
      const { key, params } = errorMessageKey(caught);
      form.setError('root', { type: 'server', message: t(key, params) });
    }
  });

  const later = async () => {
    try {
      await skip.mutateAsync();
      onLater();
    } catch (caught) {
      const { key, params } = errorMessageKey(caught);
      form.setError('root', { type: 'server', message: t(key, params) });
    }
  };

  return (
    <Form {...form}>
      <form
        noValidate
        className="flex max-w-2xl flex-col gap-5"
        onSubmit={(event) => {
          event.preventDefault();
          void save();
        }}
      >
        <p className="text-muted-foreground">
          {t('welcome.enrichment.intro', {
            min: ENRICHMENT_MIN_LENGTH,
            max: ENRICHMENT_MAX_LENGTH,
          })}
        </p>
        <FormErrorAlert message={form.formState.errors.root?.message} />
        {QUESTIONS.map((name) => (
          <TextareaField
            key={name}
            control={form.control}
            name={name}
            label={t(`welcome.enrichment.questions.${name}`)}
            optional
            maxLength={ENRICHMENT_MAX_LENGTH}
            rows={4}
          />
        ))}
        <fieldset className="flex flex-col gap-3">
          <legend className="text-sm font-medium">{t('welcome.enrichment.social.title')}</legend>
          <InfoNotice>{t('welcome.enrichment.social.adminsOnly')}</InfoNotice>
          {accounts.fields.map((field, index) => (
            <div key={field.id} className="flex flex-col gap-2 sm:flex-row sm:items-start">
              <TextField
                className="sm:flex-1"
                control={form.control}
                name={`socialMedia.${index}.network`}
                label={t('welcome.enrichment.social.network')}
                inputProps={{ maxLength: SOCIAL_HANDLE_MAX }}
              />
              <TextField
                className="sm:flex-1"
                control={form.control}
                name={`socialMedia.${index}.handle`}
                label={t('welcome.enrichment.social.handle')}
                inputProps={{ maxLength: SOCIAL_HANDLE_MAX, autoCapitalize: 'none' }}
              />
              <Button
                type="button"
                variant="ghost"
                className="self-start sm:mt-7"
                aria-label={t('welcome.enrichment.social.remove', { n: index + 1 })}
                onClick={() => accounts.remove(index)}
              >
                <Trash2Icon aria-hidden="true" />
                <span className="sm:sr-only">{t('common.actions.remove')}</span>
              </Button>
            </div>
          ))}
          {accounts.fields.length < SOCIAL_MEDIA_MAX ? (
            <div>
              <Button
                type="button"
                variant="outline"
                onClick={() => accounts.append({ network: '', handle: '' })}
              >
                <PlusIcon aria-hidden="true" />
                {t('welcome.enrichment.social.add')}
              </Button>
            </div>
          ) : (
            <p className="text-sm text-muted-foreground">
              {t('welcome.enrichment.social.max', { count: SOCIAL_MEDIA_MAX })}
            </p>
          )}
        </fieldset>
        <div className="flex flex-wrap gap-2">
          <Button type="submit" disabled={submit.isPending || skip.isPending}>
            {submit.isPending ? <Spinner /> : null}
            {t('welcome.enrichment.save')}
          </Button>
          <Button
            type="button"
            variant="ghost"
            disabled={submit.isPending || skip.isPending}
            onClick={() => void later()}
          >
            {t('welcome.actions.later')}
          </Button>
        </div>
      </form>
    </Form>
  );
}

/**
 * Step 4: four free-text questions (50 to 500 characters each, no suggestions, at least one to
 * save) and up to six social media accounts that only administrators see. "Skip for now" is allowed.
 */
export function EnrichmentStep({ onDone, onLater }: { onDone: () => void; onLater: () => void }) {
  const { data, isPending } = useMyEnrichment();
  if (isPending) return <FormSkeleton />;
  return <EnrichmentForm saved={data ?? null} onDone={onDone} onLater={onLater} />;
}
