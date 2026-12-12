import { zodResolver } from '@hookform/resolvers/zod';
import { useId } from 'react';
import { useForm, useWatch } from 'react-hook-form';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';

import { passwordChangeSchema, type PasswordChangeFormValues } from '@/auth/schemas';
import { applyServerErrors, FormErrorAlert, PasswordField, SectionCard } from '@/components/common';
import { Button } from '@/components/ui/button';
import { Form } from '@/components/ui/form';
import { Spinner } from '@/components/ui/spinner';
import { errorMessageKey } from '@/data/errors';
import { useChangePassword } from '@/data/hooks';
import { PasswordRules } from '@/features/auth/components/PasswordRules';

const EMPTY: PasswordChangeFormValues = {
  currentPassword: '',
  newPassword: '',
  confirmPassword: '',
};

/** Current, new and confirmed password. Nothing typed here is ever logged or shown in a toast. */
export function ChangePasswordForm() {
  const { t } = useTranslation();
  const change = useChangePassword();
  const rulesId = useId();
  const form = useForm<PasswordChangeFormValues>({
    resolver: zodResolver(passwordChangeSchema),
    defaultValues: EMPTY,
  });
  const newPassword = useWatch({ control: form.control, name: 'newPassword' });

  const submit = form.handleSubmit(async (values) => {
    try {
      await change.mutateAsync({
        currentPassword: values.currentPassword,
        newPassword: values.newPassword,
      });
      form.reset(EMPTY);
      toast.success(t('profile.password.success'));
    } catch (caught) {
      if (applyServerErrors(form, caught)) return;
      const { key, params } = errorMessageKey(caught);
      form.setError('root', { type: 'server', message: t(key, params) });
    }
  });

  return (
    <SectionCard
      id="password"
      title={t('profile.password.title')}
      description={t('profile.password.description')}
      className="scroll-mt-24"
    >
      <Form {...form}>
        <form
          noValidate
          onSubmit={(event) => {
            event.preventDefault();
            void submit();
          }}
          className="flex scroll-pb-32 flex-col gap-4"
        >
          <FormErrorAlert message={form.formState.errors.root?.message} />
          <PasswordField
            control={form.control}
            name="currentPassword"
            label={t('profile.password.current')}
            autoComplete="current-password"
            required
          />
          <PasswordField
            control={form.control}
            name="newPassword"
            label={t('profile.password.new')}
            autoComplete="new-password"
            required
          />
          <PasswordRules id={rulesId} value={newPassword} />
          <PasswordField
            control={form.control}
            name="confirmPassword"
            label={t('profile.password.confirm')}
            autoComplete="new-password"
            required
          />
          <div>
            <Button type="submit" disabled={change.isPending}>
              {change.isPending ? <Spinner aria-hidden="true" /> : null}
              {change.isPending ? t('profile.password.submitting') : t('profile.password.submit')}
            </Button>
          </div>
        </form>
      </Form>
    </SectionCard>
  );
}
