import { useEffect, useMemo, useState } from 'react';
import { useForm, useFormState, useWatch } from 'react-hook-form';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';

import { usePolicy, useSubject } from '@/auth';
import { FormErrorAlert, SelectField, TextareaField } from '@/components/common/FormFields';
import { InfoNotice } from '@/components/common/InfoNotice';
import { ResponsiveDialog } from '@/components/common/ResponsiveDialog';
import { UnsavedChangesGuard } from '@/components/common/UnsavedChangesGuard';
import { Button } from '@/components/ui/button';
import { Form } from '@/components/ui/form';
import { Spinner } from '@/components/ui/spinner';
import { useAssignRole, useChapters } from '@/data/hooks';
import { ROLES, type MemberSummary, type Scope } from '@/domain';
import { roleAssignmentInputSchema } from '@/domain/schemas';
import { labelKeys } from '@/i18n/labels';
import { translateValidationMessage } from '@/i18n/public';

import { MemberPicker } from './MemberPicker';
import {
  REASON_MAX,
  problemsFromError,
  schemaResolver,
  scopeFromForm,
  toRoleInput,
  type AssignFormValues,
} from './rolesForm';
import { explainDenial, scopeAfterRoleChange, scopeOptionsForRole } from './rolesView';
import { ScopeFields } from './ScopeFields';

const FORM_ID = 'assign-role-form';

const resolver = schemaResolver<AssignFormValues>(roleAssignmentInputSchema, toRoleInput);

export interface AssignRoleDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

/** Assign a manual role. Mounted only while open, so the form always starts fresh. */
export function AssignRoleDialog({ open, onOpenChange }: AssignRoleDialogProps) {
  if (!open) return null;
  return <AssignRoleBody onOpenChange={onOpenChange} />;
}

function AssignRoleBody({ onOpenChange }: { onOpenChange: (open: boolean) => void }) {
  const { t } = useTranslation();
  const policy = usePolicy();
  const subject = useSubject();
  const assign = useAssignRole();
  const chapters = useChapters();
  const [member, setMember] = useState<MemberSummary | null>(null);

  const form = useForm<AssignFormValues>({
    resolver,
    defaultValues: {
      userId: '',
      role: '',
      scopeLevel: '',
      chapter: '',
      chapters: [],
      reason: '',
    },
  });
  const { isDirty, errors, isSubmitting } = useFormState({ control: form.control });
  const values = useWatch({ control: form.control }) as AssignFormValues;
  const role = values.role === '' ? null : values.role;

  const firstChapter = chapters.data?.[0]?.id;
  // The roles this administrator could assign at all (judged at each role's default scope).
  const roleOptions = useMemo(() => {
    if (!firstChapter) return [];
    return ROLES.filter((r) => {
      const level = scopeAfterRoleChange(r, null);
      const probe: Scope =
        level === 'chapter'
          ? { level, chapterIds: [firstChapter] }
          : level === 'multi_chapter'
            ? { level, chapterIds: (chapters.data ?? []).slice(0, 2).map((c) => c.id) }
            : { level };
      return policy.assignableRoles(probe).includes(r);
    }).map((r) => ({ value: r, label: t(labelKeys.role(r)) }));
  }, [firstChapter, chapters.data, policy, t]);

  const scope = scopeFromForm(values);
  const check =
    member && role && scope
      ? policy.checkAssignRole(role, scope, {
          userId: member.userId,
          // The target's full roles (all open roles), so the rank rule matches the server.
          currentRoles: member.roles.map((r) => r.role),
        })
      : null;
  const denied = check !== null && !check.allowed;

  const chooseMember = (next: MemberSummary | null) => {
    setMember(next);
    form.setValue('userId', next?.userId ?? '', {
      shouldDirty: true,
      shouldValidate: form.formState.isSubmitted,
    });
  };

  // A role the current level does not fit moves the level to one the role allows.
  const level = values.scopeLevel;
  useEffect(() => {
    if (!role) return;
    const next = scopeAfterRoleChange(role, level || null);
    if (next !== level) {
      form.setValue('scopeLevel', next, { shouldDirty: true });
      form.setValue('chapter', '');
      form.setValue('chapters', []);
    }
  }, [role, level, form]);

  const submit = form.handleSubmit(async () => {
    if (denied) return;
    const input = toRoleInput(form.getValues()) as Parameters<typeof assign.mutateAsync>[0];
    try {
      await assign.mutateAsync(input);
      toast.success(t('accessRoles.toasts.assigned'));
      form.reset(form.getValues());
      onOpenChange(false);
    } catch (caught) {
      let focused = false;
      for (const problem of problemsFromError(caught, {
        'admin.errors.roleAlreadyHeld': {
          field: 'role',
          key: 'accessRoles.errors.roleAlreadyHeld',
          params: {},
        },
      })) {
        form.setError((problem.field ?? 'root') as 'root', {
          type: 'server',
          message: t(problem.key, problem.params),
        });
        if (problem.field && !focused) {
          form.setFocus(problem.field as 'role');
          focused = true;
        }
      }
    }
  });

  return (
    <ResponsiveDialog
      open
      onOpenChange={onOpenChange}
      size="lg"
      title={t('accessRoles.assign.title')}
      description={t('accessRoles.assign.description')}
      footer={
        <>
          <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
            {t('common.actions.cancel')}
          </Button>
          <Button type="submit" form={FORM_ID} disabled={isSubmitting || denied}>
            {isSubmitting ? <Spinner aria-hidden="true" /> : null}
            {isSubmitting ? t('accessRoles.assign.saving') : t('accessRoles.assign.save')}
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

          <MemberPicker
            label={t('accessRoles.form.member')}
            value={member}
            onChange={chooseMember}
            excludeIds={subject ? [subject.userId] : []}
            hint={t('accessRoles.form.memberHint')}
            error={errors.userId ? translateValidationMessage(t, errors.userId.message) : undefined}
          />

          <SelectField
            control={form.control}
            name="role"
            label={t('accessRoles.form.role')}
            required
            options={roleOptions}
          />
          {role ? (
            <ScopeFields
              form={form}
              levels={scopeOptionsForRole(role)}
              levelLabel={t('accessRoles.form.scope')}
            />
          ) : null}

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
                  {t('accessRoles.form.reasonCount', {
                    count: values.reason.length,
                    max: REASON_MAX,
                  })}
                </span>
              </>
            }
          />

          <div role="status" aria-live="polite">
            {denied ? (
              <InfoNotice tone="warning">{t(explainDenial(check?.reason))}</InfoNotice>
            ) : null}
          </div>
        </form>
      </Form>
    </ResponsiveDialog>
  );
}
