import { useEffect, useState } from 'react';
import { useForm, useFormState, useWatch } from 'react-hook-form';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';

import { usePolicy, useSubject } from '@/auth';
import { FormErrorAlert, TextareaField, TextField } from '@/components/common/FormFields';
import { InfoNotice } from '@/components/common/InfoNotice';
import { ResponsiveDialog } from '@/components/common/ResponsiveDialog';
import { UnsavedChangesGuard } from '@/components/common/UnsavedChangesGuard';
import { Button } from '@/components/ui/button';
import {
  FormControl,
  FormField,
  FormItem,
  FormLabel,
  FormMessage,
  Form,
} from '@/components/ui/form';
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectLabel,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Spinner } from '@/components/ui/spinner';
import { useCreateSpecialAssignment } from '@/data/hooks';
import type { MemberSummary, Permission } from '@/domain';
import { DB_LIMITS } from '@/domain/limits';
import { specialAssignmentInputSchema } from '@/domain/schemas';
import { labelKeys } from '@/i18n/labels';
import { translateValidationMessage } from '@/i18n/public';
import { clock } from '@/lib/clock';

import { MemberPicker } from './MemberPicker';
import {
  REASON_MAX,
  defaultWindow,
  endForPreset,
  problemsFromError,
  schemaResolver,
  scopeFromForm,
  toSpecialInput,
  windowDays,
  type SpecialFormValues,
} from './rolesForm';
import {
  durationPresets,
  permissionOptionsForSpecial,
  scopeOptionsForPermission,
} from './rolesView';
import { ScopeFields } from './ScopeFields';

const FORM_ID = 'special-assignment-form';

const resolver = schemaResolver<SpecialFormValues>(
  specialAssignmentInputSchema,
  toSpecialInput,
  (values, messages) => {
    const input = toSpecialInput(values) as { startsAt: string; endsAt: string };
    if (!input.startsAt || !input.endsAt) {
      if (!input.startsAt) messages.startDate ??= 'validation.required';
      if (!input.endsAt) messages.endDate ??= 'validation.required';
      return;
    }
    // The schema checks the window only when every other field is valid, so the form checks it
    // itself and says why (the schema's key for "too long" is generic).
    const start = Date.parse(input.startsAt);
    const end = Date.parse(input.endsAt);
    if (messages.endDate === 'dbCore.errors.invalidDuration') {
      messages.endDate = 'accessRoles.errors.durationTooLong';
    }
    if (messages.endDate) return;
    if (end <= start) messages.endDate = 'validation.endBeforeStart';
    else if (end > start + DB_LIMITS.SPECIAL_MAX_DAYS * 86_400_000) {
      messages.endDate = 'accessRoles.errors.durationTooLong';
    } else if (end <= clock.now().getTime()) messages.endDate = 'validation.mustBeInFuture';
  },
);

export interface SpecialAssignmentDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

/** Grant a time-boxed special permission. Mounted only while open, so the form starts fresh. */
export function SpecialAssignmentDialog({ open, onOpenChange }: SpecialAssignmentDialogProps) {
  if (!open) return null;
  return <SpecialBody onOpenChange={onOpenChange} />;
}

function SpecialBody({ onOpenChange }: { onOpenChange: (open: boolean) => void }) {
  const { t } = useTranslation();
  const policy = usePolicy();
  const subject = useSubject();
  const create = useCreateSpecialAssignment();
  const [member, setMember] = useState<MemberSummary | null>(null);
  const [approver, setApprover] = useState<MemberSummary | null>(null);

  const form = useForm<SpecialFormValues>({
    resolver,
    defaultValues: {
      userId: '',
      permission: '',
      scopeLevel: '',
      chapter: '',
      chapters: [],
      approverId: '',
      reason: '',
      ...defaultWindow(clock.now(), 30),
    },
  });
  const { isDirty, errors, isSubmitting } = useFormState({ control: form.control });
  const values = useWatch({ control: form.control }) as SpecialFormValues;
  const permission = values.permission === '' ? null : values.permission;
  const level = values.scopeLevel;

  // A permission the current level does not fit moves the level to one it allows.
  useEffect(() => {
    if (!permission) return;
    const levels = scopeOptionsForPermission(permission);
    if (level === '' || !levels.includes(level)) {
      form.setValue(
        'scopeLevel',
        levels.includes('chapter') ? 'chapter' : (levels[0] ?? 'chapter'),
      );
      form.setValue('chapter', '');
      form.setValue('chapters', []);
    }
  }, [permission, level, form]);

  const scope = scopeFromForm(values);
  const denied =
    member !== null && permission !== null && scope !== null
      ? !policy.canCreateSpecialAssignment(permission, scope, member.userId)
      : false;
  const days = windowDays(values);

  const chooseMember = (next: MemberSummary | null) => {
    setMember(next);
    form.setValue('userId', next?.userId ?? '', {
      shouldDirty: true,
      shouldValidate: form.formState.isSubmitted,
    });
    // The approver cannot be the member who receives the permission.
    if (next && approver?.userId === next.userId) chooseApprover(null);
  };
  const chooseApprover = (next: MemberSummary | null) => {
    setApprover(next);
    form.setValue('approverId', next?.userId ?? '', {
      shouldDirty: true,
      shouldValidate: form.formState.isSubmitted,
    });
  };

  const submit = form.handleSubmit(async () => {
    if (denied) return;
    const input = toSpecialInput(form.getValues()) as Parameters<typeof create.mutateAsync>[0];
    try {
      await create.mutateAsync(input);
      toast.success(t('accessRoles.toasts.granted'));
      form.reset(form.getValues());
      onOpenChange(false);
    } catch (caught) {
      let focused = false;
      for (const problem of problemsFromError(caught)) {
        form.setError((problem.field ?? 'root') as 'root', {
          type: 'server',
          message: t(problem.key, problem.params),
        });
        if (
          problem.field &&
          problem.field !== 'approverId' &&
          problem.field !== 'userId' &&
          !focused
        ) {
          form.setFocus(problem.field as 'reason');
          focused = true;
        }
      }
    }
  });

  const groups = permissionOptionsForSpecial();

  return (
    <ResponsiveDialog
      open
      onOpenChange={onOpenChange}
      size="lg"
      title={t('accessRoles.special.title')}
      description={t('accessRoles.special.description')}
      footer={
        <>
          <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
            {t('common.actions.cancel')}
          </Button>
          <Button type="submit" form={FORM_ID} disabled={isSubmitting || denied}>
            {isSubmitting ? <Spinner aria-hidden="true" /> : null}
            {isSubmitting ? t('accessRoles.special.saving') : t('accessRoles.special.save')}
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
            error={errors.userId ? translateValidationMessage(t, errors.userId.message) : undefined}
          />

          <FormField
            control={form.control}
            name="permission"
            render={({ field }) => (
              <FormItem>
                <FormLabel>{t('accessRoles.form.permission')}</FormLabel>
                <Select value={field.value} onValueChange={field.onChange} name={field.name}>
                  <FormControl>
                    <SelectTrigger
                      ref={field.ref}
                      onBlur={field.onBlur}
                      className="w-full"
                      aria-required
                    >
                      <SelectValue />
                    </SelectTrigger>
                  </FormControl>
                  <SelectContent position="popper">
                    {groups.map((group) => (
                      <SelectGroup key={group.group}>
                        <SelectLabel>{t(labelKeys.permissionGroup(group.group))}</SelectLabel>
                        {group.permissions.map((p: Permission) => (
                          <SelectItem key={p} value={p}>
                            {t(labelKeys.permission(p))}
                          </SelectItem>
                        ))}
                      </SelectGroup>
                    ))}
                  </SelectContent>
                </Select>
                <FormMessage />
              </FormItem>
            )}
          />

          {permission ? (
            <ScopeFields
              form={form}
              levels={scopeOptionsForPermission(permission)}
              levelLabel={t('accessRoles.form.scope')}
            />
          ) : null}

          <fieldset className="flex min-w-0 flex-col gap-3">
            <legend className="text-sm leading-none font-medium">
              {t('accessRoles.form.window')}
            </legend>
            <p className="text-sm text-muted-foreground">
              {t('accessRoles.form.windowHint', { max: DB_LIMITS.SPECIAL_MAX_DAYS })}
            </p>
            <div className="grid grid-cols-1 gap-4 min-[420px]:grid-cols-2">
              <TextField
                control={form.control}
                name="startDate"
                label={t('accessRoles.form.startDate')}
                required
                inputProps={{ type: 'date' }}
              />
              <TextField
                control={form.control}
                name="startTime"
                label={t('accessRoles.form.startTime')}
                required
                inputProps={{ type: 'time' }}
              />
              <TextField
                control={form.control}
                name="endDate"
                label={t('accessRoles.form.endDate')}
                required
                inputProps={{ type: 'date' }}
              />
              <TextField
                control={form.control}
                name="endTime"
                label={t('accessRoles.form.endTime')}
                required
                inputProps={{ type: 'time' }}
              />
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-sm text-muted-foreground">{t('accessRoles.form.presets')}</span>
              {durationPresets.map((preset) => (
                <Button
                  key={preset}
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => {
                    const end = endForPreset(values.startDate, values.startTime, preset);
                    form.setValue('endDate', end.endDate, {
                      shouldDirty: true,
                      shouldValidate: true,
                    });
                    form.setValue('endTime', end.endTime, {
                      shouldDirty: true,
                      shouldValidate: true,
                    });
                  }}
                >
                  {t('accessRoles.form.presetDays', { count: preset })}
                </Button>
              ))}
            </div>
            {days !== null && days > 0 ? (
              <p className="text-sm text-muted-foreground">
                {t('accessRoles.form.windowLength', { count: days })}
              </p>
            ) : null}
          </fieldset>

          <MemberPicker
            label={t('accessRoles.form.approver')}
            value={approver}
            onChange={chooseApprover}
            memberTypes={['advisor', 'senior']}
            excludeIds={[member?.userId, subject?.userId].filter((id): id is string => !!id)}
            hint={t('accessRoles.form.approverHint')}
            error={
              errors.approverId
                ? translateValidationMessage(t, errors.approverId.message)
                : undefined
            }
          />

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

          <InfoNotice tone="info">{t('accessRoles.special.approverNote')}</InfoNotice>
          <div role="status" aria-live="polite">
            {denied ? (
              <InfoNotice tone="warning">{t('accessRoles.denial.special')}</InfoNotice>
            ) : null}
          </div>
        </form>
      </Form>
    </ResponsiveDialog>
  );
}
