import { useForm, useFormState } from 'react-hook-form';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';

import {
  applyServerErrors,
  FormErrorAlert,
  InfoNotice,
  SectionCard,
  SwitchField,
  UnsavedChangesGuard,
} from '@/components/common';
import { Button } from '@/components/ui/button';
import { Form } from '@/components/ui/form';
import { Spinner } from '@/components/ui/spinner';
import { errorMessageKey } from '@/data/errors';
import { useUpdateOwnProfile } from '@/data/hooks';
import type { CurrentMember } from '@/domain';

interface Values {
  showInDirectory: boolean;
}

/**
 * Directory visibility. Parents are never listed, so they get a note and no switch. The
 * "allow messages" setting is not offered to anyone until messaging returns (bug 9); its stored
 * value is left untouched because only `showInDirectory` is ever sent.
 */
export function PrivacyForm({ member, canEdit }: { member: CurrentMember; canEdit: boolean }) {
  const { t } = useTranslation();
  const update = useUpdateOwnProfile();
  const isParent = member.memberType === 'parent';
  const form = useForm<Values>({
    defaultValues: { showInDirectory: member.privacy.showInDirectory },
  });
  const { isDirty, errors, isSubmitting } = useFormState({ control: form.control });

  const submit = form.handleSubmit(async (values) => {
    try {
      const saved = await update.mutateAsync({
        privacy: { showInDirectory: values.showInDirectory },
      });
      toast.success(t('profile.privacy.saved'));
      form.reset({ showInDirectory: saved.privacy.showInDirectory });
    } catch (caught) {
      if (applyServerErrors(form, caught)) return;
      const { key, params } = errorMessageKey(caught);
      form.setError('root', { type: 'server', message: t(key, params) });
    }
  });

  return (
    <SectionCard
      id="privacy"
      title={t('profile.privacy.title')}
      description={t('profile.privacy.description')}
      className="scroll-mt-24"
    >
      {isParent ? (
        <InfoNotice tone="neutral">{t('profile.privacy.parentNote')}</InfoNotice>
      ) : (
        <Form {...form}>
          <form
            noValidate
            onSubmit={(event) => {
              event.preventDefault();
              void submit();
            }}
            className="flex flex-col gap-4"
          >
            <UnsavedChangesGuard when={isDirty && !isSubmitting} />
            <FormErrorAlert message={errors.root?.message} />
            <SwitchField
              control={form.control}
              name="showInDirectory"
              label={t('profile.privacy.showInDirectory.label')}
              description={t('profile.privacy.showInDirectory.description')}
              disabled={!canEdit}
            />
            {canEdit ? (
              <div>
                <Button type="submit" disabled={!isDirty || isSubmitting}>
                  {isSubmitting ? <Spinner aria-hidden="true" /> : null}
                  {t('profile.privacy.save')}
                </Button>
              </div>
            ) : null}
          </form>
        </Form>
      )}
    </SectionCard>
  );
}
