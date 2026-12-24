import { zodResolver } from '@hookform/resolvers/zod';
import { ImageIcon, Trash2Icon } from 'lucide-react';
import { useRef, useState } from 'react';
import { useForm, useFormState } from 'react-hook-form';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import { z } from 'zod';

import {
  applyServerErrors,
  FormErrorAlert,
  KeyValueList,
  SectionCard,
  SelectField,
  TextareaField,
  UnsavedChangesGuard,
  UserAvatar,
} from '@/components/common';
import { Button } from '@/components/ui/button';
import { Form } from '@/components/ui/form';
import { Spinner } from '@/components/ui/spinner';
import { errorMessageKey } from '@/data/errors';
import { useUpdateOwnProfile } from '@/data/hooks';
import { DateTime } from '@/components/common';
import { MESSAGE_LANGUAGES, type CurrentMember, type MessageLanguage } from '@/domain';
import { hasPhotoConsent } from '@/domain/rules/consents';
import { LIMITS } from '@/domain/schemas';
import { vmsg } from '@/i18n/validation';

import { AvatarError, prepareAvatar } from '../lib/avatar';

const FORM_ID = 'profile-personal-form';
const schema = z.object({
  bio: z.string().max(LIMITS.bio, { error: vmsg('validation.tooLong', { count: LIMITS.bio }) }),
  language: z.enum(MESSAGE_LANGUAGES),
});
type Values = z.infer<typeof schema>;

/** `undefined` keeps the stored photo, `null` removes it, a string is a newly prepared photo. */
type AvatarChange = string | null | undefined;

export interface PersonalDetailsFormProps {
  member: CurrentMember;
  /** False when the member may not edit their profile: the card is then read-only. */
  canEdit: boolean;
}

/**
 * Bio, photo and the language of emails and text messages (the only fields a member edits besides
 * privacy, phone and password). The message language is separate from the interface language
 * switch, which stays per browser.
 */
export function PersonalDetailsForm({ member, canEdit }: PersonalDetailsFormProps) {
  const { t } = useTranslation();
  const update = useUpdateOwnProfile();
  const fileInput = useRef<HTMLInputElement>(null);
  const [avatar, setAvatar] = useState<AvatarChange>(undefined);
  const [avatarError, setAvatarError] = useState<string | null>(null);
  const photoAllowed = hasPhotoConsent(member.private.consents);
  const uploadAllowed = canEdit && photoAllowed;

  const form = useForm<Values>({
    resolver: zodResolver(schema),
    defaultValues: { bio: member.bio ?? '', language: member.language },
  });
  const { isDirty, dirtyFields, errors, isSubmitting } = useFormState({ control: form.control });
  const dirty = isDirty || avatar !== undefined;
  const shownAvatar = avatar === undefined ? member.avatarUrl : avatar;

  const onPick = async (file: File | undefined) => {
    if (!file) return;
    setAvatarError(null);
    try {
      setAvatar(await prepareAvatar(file));
    } catch (caught) {
      const problem = caught instanceof AvatarError ? caught.problem : 'decode';
      setAvatarError(t(`profile.personal.avatar.errors.${problem}`));
    } finally {
      if (fileInput.current) fileInput.current.value = '';
    }
  };

  const submit = form.handleSubmit(async (values) => {
    const input: { bio?: string | null; avatarUrl?: string | null; language?: MessageLanguage } =
      {};
    if (dirtyFields.bio) input.bio = values.bio.trim() === '' ? null : values.bio.trim();
    if (dirtyFields.language) input.language = values.language;
    if (avatar !== undefined) input.avatarUrl = avatar;
    try {
      const saved = await update.mutateAsync(input);
      toast.success(t('profile.personal.saved'));
      form.reset({ bio: saved.bio ?? '', language: saved.language });
      setAvatar(undefined);
    } catch (caught) {
      if (applyServerErrors(form, caught)) return;
      const { key, params } = errorMessageKey(caught);
      form.setError('root', { type: 'server', message: t(key, params) });
    }
  });

  return (
    <SectionCard
      id="personal"
      title={t('profile.personal.title')}
      description={t('profile.personal.description')}
      className="scroll-mt-24"
    >
      <UnsavedChangesGuard when={dirty && !isSubmitting} />
      <KeyValueList
        layout="stacked"
        className="mb-4"
        items={[
          { id: 'email', label: t('profile.personal.email'), value: member.private.email },
          {
            id: 'birthDate',
            label: t('profile.personal.birthDate'),
            hidden: !member.private.birthDate,
            value: member.private.birthDate ? (
              <DateTime value={`${member.private.birthDate}T12:00:00.000Z`} format="dateLong" />
            ) : null,
          },
        ]}
      />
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
          <FormErrorAlert message={errors.root?.message} />

          <fieldset className="flex flex-col gap-3" disabled={!canEdit}>
            <legend className="mb-1 text-sm font-medium">
              {t('profile.personal.avatar.label')}
            </legend>
            <div className="flex flex-wrap items-center gap-3">
              <UserAvatar
                name={member.displayName}
                seed={member.userId}
                src={shownAvatar}
                size="xl"
                decorative={false}
              />
              <div className="flex flex-wrap gap-2">
                <Button
                  type="button"
                  variant="outline"
                  disabled={!uploadAllowed}
                  onClick={() => fileInput.current?.click()}
                >
                  <ImageIcon aria-hidden="true" />
                  {shownAvatar
                    ? t('profile.personal.avatar.change')
                    : t('profile.personal.avatar.choose')}
                </Button>
                {shownAvatar ? (
                  <Button type="button" variant="ghost" onClick={() => setAvatar(null)}>
                    <Trash2Icon aria-hidden="true" />
                    {t('profile.personal.avatar.remove')}
                  </Button>
                ) : null}
              </div>
              <input
                ref={fileInput}
                type="file"
                accept="image/jpeg,image/png,image/webp"
                className="sr-only"
                tabIndex={-1}
                aria-label={t('profile.personal.avatar.choose')}
                disabled={!uploadAllowed}
                onChange={(event) => void onPick(event.target.files?.[0])}
              />
            </div>
            <p className="text-sm text-muted-foreground">{t('profile.personal.avatar.note')}</p>
            <p className="text-sm text-muted-foreground">
              {photoAllowed
                ? t('profile.personal.avatar.requirements')
                : t('profile.personal.avatar.noConsent')}
            </p>
            <div role="status" aria-live="polite" className="text-sm">
              {avatar === null
                ? t('profile.personal.avatar.removed')
                : avatar
                  ? t('profile.personal.avatar.preview')
                  : null}
            </div>
            {avatarError ? (
              <p role="alert" className="text-sm text-destructive">
                {avatarError}
              </p>
            ) : null}
          </fieldset>

          <TextareaField
            control={form.control}
            name="bio"
            label={t('profile.personal.bio.label')}
            description={t('profile.personal.bio.description', { max: LIMITS.bio })}
            disabled={!canEdit}
            maxLength={LIMITS.bio}
            rows={4}
            optional
          />

          <SelectField
            control={form.control}
            name="language"
            label={t('profile.personal.language.label')}
            description={t('profile.personal.language.description')}
            disabled={!canEdit}
            options={MESSAGE_LANGUAGES.map((value) => ({
              value,
              label: t(`profile.personal.language.options.${value}`),
            }))}
          />

          {canEdit ? (
            <div className="flex flex-wrap items-center gap-3">
              <Button type="submit" disabled={!dirty || isSubmitting}>
                {isSubmitting ? <Spinner aria-hidden="true" /> : null}
                {isSubmitting ? t('profile.personal.saving') : t('profile.personal.save')}
              </Button>
              {!dirty ? (
                <span className="text-sm text-muted-foreground">
                  {t('profile.personal.unchanged')}
                </span>
              ) : null}
            </div>
          ) : null}
        </form>
      </Form>
    </SectionCard>
  );
}
