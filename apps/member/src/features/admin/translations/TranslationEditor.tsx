import { zodResolver } from '@hookform/resolvers/zod';
import { CircleAlertIcon, ExternalLinkIcon } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { useForm, useFormState, useWatch } from 'react-hook-form';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router';
import { toast } from 'sonner';
import { z } from 'zod';

import { canAccessRoute, useCan, useSubject } from '@/auth';
import {
  ConfirmDialog,
  DetailSkeleton,
  ErrorState,
  InfoNotice,
  ResponsiveTabs,
  SideDrawer,
  StatusBadge,
  UnsavedChangesGuard,
  applyServerErrors,
} from '@/components/common';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import {
  Form,
  FormControl,
  FormDescription,
  FormField,
  FormItem,
  FormLabel,
  FormMessage,
} from '@/components/ui/form';
import { Spinner } from '@/components/ui/spinner';
import { Textarea } from '@/components/ui/textarea';
import { errorMessageKey } from '@/data/errors';
import { useMarkTranslationReviewed, useUpdateTranslation } from '@/data/hooks';
import { LOCALES, type Locale } from '@/domain';
import { translationFieldsSchema } from '@/domain/schemas';
import { labelKeys, otherLocale, useLocalized } from '@/i18n/public';
import { paths } from '@/lib/routes';
import { cn } from '@/lib/utils';

import {
  useTranslationSource,
  type LocaleFields,
  type TranslationSourceRecord,
} from './useTranslationSource';
import { canOfferReview, fieldsFor, limitFor, taskKey, type TaskRef } from './translationView';

interface FormValues {
  fields: Record<string, string>;
}

const SELF_REVIEW_KEY = 'integration.errors.selfReview';

export interface TranslationEditorProps {
  /** The `?task=` item, or null when the drawer is closed. */
  task: TaskRef | null;
  onClose: () => void;
  /** Languages this person saved in this session ("type:id:locale"): they may not review them. */
  editedByMe: ReadonlySet<string>;
  onEdited: (key: string) => void;
}

function sameFields(a: LocaleFields, b: Record<string, string>, fields: readonly string[]) {
  return fields.every((field) => (a[field] ?? '').trim() === (b[field] ?? '').trim());
}

function firstOpenLocale(record: TranslationSourceRecord): Locale {
  return (
    LOCALES.find((locale) => record.status[locale] === 'missing') ??
    LOCALES.find((locale) => record.status[locale] !== 'reviewed') ??
    'en'
  );
}

/**
 * The translation editor, a drawer opened by `?task=<type:entityId>`. One language is edited at a
 * time (tabs), the other is shown read-only as the reference. Saving, saving as reviewed and
 * marking reviewed are checked again by the repository, including the four-eyes rule.
 */
export function TranslationEditor({ task, onClose, editedByMe, onEdited }: TranslationEditorProps) {
  const { t } = useTranslation();
  const { text } = useLocalized();
  const subject = useSubject();
  const source = useTranslationSource(task);
  const record = source.record;

  const [choice, setChoice] = useState<{ key: string; locale: Locale } | null>(null);
  const [pendingSwitch, setPendingSwitch] = useState<
    { kind: 'close' } | { kind: 'locale'; locale: Locale } | null
  >(null);
  const [problemState, setProblem] = useState<{
    scope: string;
    key: string;
    params: Record<string, string | number>;
  } | null>(null);

  const key = task ? taskKey(task.entityType, task.entityId) : '';
  const locale: Locale =
    choice && choice.key === key ? choice.locale : record ? firstOpenLocale(record) : 'en';
  const reference = otherLocale(locale);
  const scope = `${key}:${locale}`;
  // An error belongs to the language it happened in; switching language or item hides it.
  const problem = problemState?.scope === scope ? problemState : null;

  const entityType = task?.entityType ?? 'announcement';
  const fieldNames = fieldsFor(entityType);
  const schema = useMemo(
    () => z.object({ fields: translationFieldsSchema(entityType) }),
    [entityType],
  );
  const form = useForm<FormValues>({
    resolver: zodResolver(schema) as never,
    defaultValues: { fields: {} },
  });
  const { isDirty, isSubmitting } = useFormState({ control: form.control });
  const watched = useWatch({ control: form.control, name: 'fields' });

  const currentFields = record?.fields[locale];
  const sourceKey = currentFields ? JSON.stringify(currentFields) : '';
  useEffect(() => {
    if (!sourceKey) return;
    form.reset({ fields: JSON.parse(sourceKey) as Record<string, string> });
  }, [form, sourceKey, key, locale]);

  const update = useUpdateTranslation();
  const review = useMarkTranslationReviewed();
  const busy = isSubmitting || update.isPending || review.isPending;

  const target = { chapterId: record?.chapterId ?? null };
  const canCreate = useCan('translation.create', target);
  const canReview = useCan('translation.review', target);
  const isSysadmin = useCan('system.manage');

  const status = record?.status[locale] ?? 'missing';
  const mine = editedByMe.has(`${key}:${locale}`);
  const offerMarkReviewed =
    canReview && !!record?.editable && canOfferReview(status, mine, isSysadmin);

  const showError = (caught: unknown) => {
    if (applyServerErrors(form, caught)) {
      setProblem(null);
      const root = form.formState.errors.root?.message;
      if (root) setProblem({ scope, key: root, params: {} });
      return;
    }
    const { key: errorKey, params } = errorMessageKey(caught);
    if (errorKey === SELF_REVIEW_KEY) onEdited(`${key}:${locale}`);
    setProblem({ scope, key: errorKey, params });
  };

  const save = (reviewed: boolean) =>
    form.handleSubmit(async (values) => {
      if (!task || !record) return;
      setProblem(null);
      // Keep this language open: saving changes which language "needs work first".
      setChoice({ key, locale });
      const unchanged = sameFields(record.fields[locale], values.fields, fieldNames);
      try {
        await update.mutateAsync({
          entityType: task.entityType,
          entityId: task.entityId,
          locale,
          fields: values.fields,
          ...(reviewed
            ? { state: 'reviewed' as const }
            : unchanged
              ? {}
              : { state: 'needs_review' as const }),
        });
        if (!unchanged) onEdited(`${key}:${locale}`);
        form.reset({ fields: values.fields });
        toast.success(
          t(reviewed ? 'adminTranslations.toasts.savedReviewed' : 'adminTranslations.toasts.saved'),
        );
      } catch (caught) {
        showError(caught);
      }
    })();

  const markReviewed = async () => {
    if (!task) return;
    setProblem(null);
    setChoice({ key, locale });
    try {
      await review.mutateAsync({ entityType: task.entityType, entityId: task.entityId, locale });
      toast.success(t('adminTranslations.toasts.reviewed'));
    } catch (caught) {
      showError(caught);
    }
  };

  const requestClose = () => (isDirty ? setPendingSwitch({ kind: 'close' }) : onClose());
  const requestLocale = (next: Locale) => {
    if (next === locale) return;
    if (isDirty) setPendingSwitch({ kind: 'locale', locale: next });
    else setChoice({ key, locale: next });
  };

  const original = (() => {
    if (!task || !subject) return null;
    switch (task.entityType) {
      case 'announcement':
        return canAccessRoute(subject, 'newsDetail') ? paths.newsDetail(task.entityId) : null;
      case 'event':
        return canAccessRoute(subject, 'eventDetail') ? paths.eventDetail(task.entityId) : null;
      case 'resource':
        return canAccessRoute(subject, 'resources')
          ? paths.resources({ q: record ? text(record.title) : undefined })
          : null;
    }
  })();

  const body = (() => {
    if (!task) return null;
    if (source.isPending && !record) return <DetailSkeleton />;
    if (!record) {
      return <ErrorState error={source.error} onRetry={source.refetch} variant="section" />;
    }
    const panel = (
      <div className="flex flex-col gap-6">
        {!record.editable ? (
          <InfoNotice tone="warning">{t('messages.errors.notEditable')}</InfoNotice>
        ) : null}
        <section
          aria-label={t('adminTranslations.editor.referenceLabel', {
            language: t(labelKeys.language(reference)),
          })}
          className="flex flex-col gap-3 rounded-lg border bg-muted/40 p-4"
        >
          <h3 className="text-sm font-semibold">
            {t('adminTranslations.editor.referenceHeading', {
              language: t(labelKeys.language(reference)),
            })}
          </h3>
          {fieldNames.map((field) => {
            const value = record.fields[reference][field] ?? '';
            return (
              <div key={field} className="flex flex-col gap-1">
                <span className="text-xs font-medium text-muted-foreground">
                  {t(`adminTranslations.fields.${field}`)}
                </span>
                {value ? (
                  <p lang={reference} className="text-sm break-words whitespace-pre-wrap">
                    {value}
                  </p>
                ) : (
                  <p className="text-sm text-muted-foreground italic">
                    {t('adminTranslations.editor.referenceEmpty')}
                  </p>
                )}
              </div>
            );
          })}
        </section>
        {problem ? (
          <Alert variant="destructive">
            <CircleAlertIcon aria-hidden="true" />
            <AlertDescription>
              <p>{t(problem.key, problem.params)}</p>
              {problem.key === SELF_REVIEW_KEY ? (
                <p>{t('adminTranslations.editor.selfReviewHelp')}</p>
              ) : null}
            </AlertDescription>
          </Alert>
        ) : null}
        <Form {...form}>
          <form
            noValidate
            onSubmit={(event) => {
              event.preventDefault();
              void save(false);
            }}
            className="flex flex-col gap-4"
            lang={locale}
          >
            {fieldNames.map((field) => {
              const limit = limitFor(task.entityType, field);
              const count = (watched?.[field] ?? '').length;
              return (
                <FormField
                  key={field}
                  control={form.control}
                  name={`fields.${field}`}
                  render={({ field: control }) => (
                    <FormItem>
                      <FormLabel>
                        {t(`adminTranslations.fields.${field}`)}{' '}
                        <span lang={undefined} className="font-normal text-muted-foreground">
                          ({t(labelKeys.language(locale))})
                        </span>
                      </FormLabel>
                      <FormControl>
                        <Textarea
                          {...control}
                          value={control.value ?? ''}
                          rows={field === 'title' ? 2 : field === 'summary' ? 3 : 8}
                          disabled={!record.editable || !canCreate}
                        />
                      </FormControl>
                      <FormDescription className={cn(count > limit && 'text-destructive')}>
                        {t('adminTranslations.editor.counter', { count, limit })}
                      </FormDescription>
                      <FormMessage />
                    </FormItem>
                  )}
                />
              );
            })}
          </form>
        </Form>
      </div>
    );
    return (
      <ResponsiveTabs
        label={t('adminTranslations.editor.languageTabs')}
        value={locale}
        onValueChange={requestLocale}
        tabs={LOCALES.map((tabLocale) => ({
          value: tabLocale,
          label: t(labelKeys.language(tabLocale)),
          content: tabLocale === locale ? panel : null,
        }))}
      />
    );
  })();

  const footer =
    task && record && record.editable ? (
      <>
        {canCreate ? (
          <Button onClick={() => void save(false)} disabled={busy}>
            {update.isPending && !update.variables?.state ? <Spinner aria-hidden="true" /> : null}
            {t('adminTranslations.actions.save')}
          </Button>
        ) : null}
        {canReview ? (
          <Button variant="outline" onClick={() => void save(true)} disabled={busy}>
            {t('adminTranslations.actions.saveAndReview')}
          </Button>
        ) : null}
        {offerMarkReviewed ? (
          <Button variant="outline" onClick={() => void markReviewed()} disabled={busy || isDirty}>
            {t('adminTranslations.actions.markReviewed')}
          </Button>
        ) : null}
        {original ? (
          <Button variant="ghost" asChild>
            <Link to={original}>
              <ExternalLinkIcon aria-hidden="true" />
              {t('adminTranslations.actions.openOriginal')}
            </Link>
          </Button>
        ) : null}
      </>
    ) : original ? (
      <Button variant="ghost" asChild>
        <Link to={original}>
          <ExternalLinkIcon aria-hidden="true" />
          {t('adminTranslations.actions.openOriginal')}
        </Link>
      </Button>
    ) : null;

  return (
    <>
      <SideDrawer
        open={!!task}
        onOpenChange={(open) => (open ? undefined : requestClose())}
        size="xl"
        title={
          record
            ? text(record.title) || t('adminTranslations.editor.untitled')
            : t('adminTranslations.editor.title')
        }
        description={t('adminTranslations.editor.description')}
        meta={
          record
            ? LOCALES.map((l) => (
                <span key={l} className="inline-flex items-center gap-1.5 text-sm">
                  {t(labelKeys.language(l))}
                  <StatusBadge kind="translation" status={record.status[l]} />
                </span>
              ))
            : null
        }
        footer={footer}
      >
        {body}
      </SideDrawer>
      <UnsavedChangesGuard when={isDirty} />
      <ConfirmDialog
        open={pendingSwitch !== null}
        onOpenChange={(open) => (open ? undefined : setPendingSwitch(null))}
        title={t('adminTranslations.discard.title')}
        description={t('adminTranslations.discard.description')}
        confirmLabel={t('adminTranslations.discard.confirm')}
        cancelLabel={t('adminTranslations.discard.cancel')}
        variant="destructive"
        onConfirm={() => {
          const next = pendingSwitch;
          setPendingSwitch(null);
          if (next?.kind === 'close') {
            form.reset();
            onClose();
          } else if (next?.kind === 'locale') {
            setChoice({ key, locale: next.locale });
          }
        }}
      />
    </>
  );
}
