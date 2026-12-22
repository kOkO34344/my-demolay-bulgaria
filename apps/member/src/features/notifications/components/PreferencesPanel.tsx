import { LockIcon } from 'lucide-react';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';

import { FilterSelect } from '@/components/common/FilterSelect';
import { ErrorState } from '@/components/common/ErrorState';
import { FormSkeleton } from '@/components/common/LoadingSkeletons';
import { InfoNotice } from '@/components/common/InfoNotice';
import { UnsavedChangesGuard } from '@/components/common/UnsavedChangesGuard';
import { Button } from '@/components/ui/button';
import { Switch } from '@/components/ui/switch';
import { errorMessageKey } from '@/data/errors';
import { useNotificationPreferences, useUpdateNotificationPreferences } from '@/data/hooks';
import {
  DIGEST_FREQUENCIES,
  NOTIFICATION_CATEGORIES,
  type DigestFrequency,
  type NotificationCategory,
  type NotificationPreferences,
} from '@/domain';
import { labelKeys } from '@/i18n/labels';
import { env } from '@/lib/env';

function samePreferences(a: NotificationPreferences, b: NotificationPreferences): boolean {
  return (
    a.digest === b.digest &&
    NOTIFICATION_CATEGORIES.every(
      (c) =>
        a.categories[c].inApp === b.categories[c].inApp &&
        a.categories[c].email === b.categories[c].email,
    )
  );
}

/**
 * Per-category in-app and email switches plus the digest. Save sends the whole object. No address is
 * shown or edited and no browser permission is ever requested. Without the edge functions no email
 * is sent, and the notice says so.
 */
export function PreferencesPanel() {
  const { t } = useTranslation();
  const query = useNotificationPreferences();
  const update = useUpdateNotificationPreferences();
  const [edits, setEdits] = useState<NotificationPreferences | null>(null);

  if (query.isPending) return <FormSkeleton fields={4} />;
  if (query.isError) {
    return (
      <ErrorState
        error={query.error}
        title={t('notifications.preferences.errorTitle')}
        onRetry={() => void query.refetch()}
        isRetrying={query.isRefetching}
      />
    );
  }

  const saved = query.data;
  const current = edits ?? saved;
  const dirty = edits !== null && !samePreferences(edits, saved);

  const setChannel = (category: NotificationCategory, channel: 'inApp' | 'email', on: boolean) =>
    setEdits({
      ...current,
      categories: {
        ...current.categories,
        [category]: { ...current.categories[category], [channel]: on },
      },
    });

  const save = () =>
    update.mutate(current, {
      onSuccess: () => {
        setEdits(null);
        toast.success(t('notifications.preferences.saved'));
      },
      onError: (error) => {
        const { key, params } = errorMessageKey(error);
        toast.error(t(key, params));
      },
    });

  return (
    <form
      className="flex max-w-2xl flex-col gap-5"
      onSubmit={(event) => {
        event.preventDefault();
        if (dirty) save();
      }}
    >
      <UnsavedChangesGuard when={dirty} />
      <div className="flex flex-col gap-1">
        <h2 className="text-lg">{t('notifications.preferences.heading')}</h2>
        <p className="text-sm text-muted-foreground">
          {t('notifications.preferences.description')}
        </p>
      </div>
      {env.functionsEnabled ? (
        <InfoNotice tone="info">{t('notifications.preferences.emailNotice')}</InfoNotice>
      ) : (
        <InfoNotice tone="demo">{t('notifications.preferences.simulatedNotice')}</InfoNotice>
      )}

      <div className="flex flex-col gap-3">
        {NOTIFICATION_CATEGORIES.map((category) => {
          const name = t(labelKeys.notificationCategory(category));
          const locked = category === 'account';
          const inAppId = `pref-${category}-inapp`;
          const emailId = `pref-${category}-email`;
          const lockedId = `pref-${category}-locked`;
          return (
            <fieldset key={category} className="flex flex-col gap-1 rounded-lg border bg-card p-4">
              <legend className="px-1 text-sm font-semibold">{name}</legend>
              <div className="flex min-h-11 items-center justify-between gap-4">
                <label htmlFor={inAppId} className="text-sm">
                  {t('notifications.preferences.inApp')}
                </label>
                <Switch
                  id={inAppId}
                  aria-label={t('notifications.preferences.inAppFor', { category: name })}
                  checked={current.categories[category].inApp}
                  disabled={locked}
                  aria-describedby={locked ? lockedId : undefined}
                  onCheckedChange={(on) => setChannel(category, 'inApp', on)}
                />
              </div>
              {locked ? (
                <p id={lockedId} className="flex items-start gap-2 text-sm text-muted-foreground">
                  <LockIcon aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
                  {t('notifications.preferences.accountLocked')}
                </p>
              ) : null}
              <div className="flex min-h-11 items-center justify-between gap-4">
                <label htmlFor={emailId} className="text-sm">
                  {t('notifications.preferences.email')}
                </label>
                <Switch
                  id={emailId}
                  aria-label={t('notifications.preferences.emailFor', { category: name })}
                  checked={current.categories[category].email}
                  onCheckedChange={(on) => setChannel(category, 'email', on)}
                />
              </div>
            </fieldset>
          );
        })}
      </div>

      <div className="flex flex-col gap-1">
        <FilterSelect<DigestFrequency>
          label={t('notifications.preferences.digestLabel')}
          value={current.digest}
          onValueChange={(digest) => setEdits({ ...current, digest })}
          options={DIGEST_FREQUENCIES.map((value) => ({
            value,
            label: t(labelKeys.digest(value)),
          }))}
          className="sm:max-w-xs"
          triggerClassName="sm:w-full"
        />
        <p className="text-sm text-muted-foreground">{t('notifications.preferences.digestHelp')}</p>
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <Button type="submit" disabled={!dirty || update.isPending}>
          {t('notifications.preferences.save')}
        </Button>
        <Button type="button" variant="outline" disabled={!dirty} onClick={() => setEdits(null)}>
          {t('common.actions.reset')}
        </Button>
        {dirty ? (
          <span role="status" className="text-sm text-muted-foreground">
            {t('notifications.preferences.unsaved')}
          </span>
        ) : null}
      </div>
    </form>
  );
}
