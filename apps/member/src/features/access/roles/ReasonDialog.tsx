import { zodResolver } from '@hookform/resolvers/zod';
import type { ReactNode } from 'react';
import { useForm, useFormState, useWatch } from 'react-hook-form';
import { useTranslation } from 'react-i18next';

import { FormErrorAlert, TextareaField } from '@/components/common/FormFields';
import { ResponsiveDialog } from '@/components/common/ResponsiveDialog';
import { UnsavedChangesGuard } from '@/components/common/UnsavedChangesGuard';
import { Button } from '@/components/ui/button';
import { Form } from '@/components/ui/form';
import { Spinner } from '@/components/ui/spinner';
import { revokeSpecialAssignmentSchema } from '@/domain/schemas';

import { REASON_MAX, problemsFromError } from './rolesForm';

interface ReasonValues {
  reason: string;
}

const resolver = zodResolver(revokeSpecialAssignmentSchema);

export interface ReasonDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  description: string;
  /** What the action acts on (member, role, scope). */
  summary: ReactNode;
  /** Translated notes under the summary. */
  notes?: ReactNode;
  confirmLabel: string;
  pendingLabel: string;
  /** Runs the write; a rejection shows inline. */
  onConfirm: (reason: string) => Promise<unknown>;
  /** Called after the write succeeded (toast, cleanup). */
  onDone: () => void;
  formId: string;
}

/** A destructive action that needs a reason of 5 to 500 characters. Mounted only while open. */
export function ReasonDialog(props: ReasonDialogProps) {
  if (!props.open) return null;
  return <ReasonDialogBody {...props} />;
}

function ReasonDialogBody({
  onOpenChange,
  title,
  description,
  summary,
  notes,
  confirmLabel,
  pendingLabel,
  onConfirm,
  onDone,
  formId,
}: ReasonDialogProps) {
  const { t } = useTranslation();
  const form = useForm<ReasonValues>({ resolver, defaultValues: { reason: '' } });
  const { isDirty, errors, isSubmitting } = useFormState({ control: form.control });
  const reason = useWatch({ control: form.control, name: 'reason' });

  const submit = form.handleSubmit(async (values) => {
    try {
      await onConfirm(values.reason.trim());
      form.reset(values);
      onDone();
      onOpenChange(false);
    } catch (caught) {
      for (const problem of problemsFromError(caught)) {
        const message = t(problem.key, problem.params);
        if (problem.field === 'reason') form.setError('reason', { type: 'server', message });
        else form.setError('root', { type: 'server', message });
      }
    }
  });

  return (
    <ResponsiveDialog
      open
      onOpenChange={onOpenChange}
      title={title}
      description={description}
      footer={
        <>
          <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
            {t('common.actions.cancel')}
          </Button>
          <Button type="submit" form={formId} variant="destructive" disabled={isSubmitting}>
            {isSubmitting ? <Spinner aria-hidden="true" /> : null}
            {isSubmitting ? pendingLabel : confirmLabel}
          </Button>
        </>
      }
    >
      <Form {...form}>
        <form
          id={formId}
          noValidate
          onSubmit={(event) => {
            event.preventDefault();
            void submit();
          }}
          className="flex scroll-pb-32 flex-col gap-4"
        >
          <UnsavedChangesGuard when={isDirty && !isSubmitting} />
          <FormErrorAlert message={errors.root?.message} />
          {summary}
          {notes}
          <TextareaField
            control={form.control}
            name="reason"
            label={t('accessRoles.form.reason')}
            required
            rows={3}
            maxLength={REASON_MAX}
            description={
              <>
                {t('accessRoles.form.reasonWarning')}{' '}
                <span>
                  {t('accessRoles.form.reasonCount', { count: reason.length, max: REASON_MAX })}
                </span>
              </>
            }
          />
        </form>
      </Form>
    </ResponsiveDialog>
  );
}
