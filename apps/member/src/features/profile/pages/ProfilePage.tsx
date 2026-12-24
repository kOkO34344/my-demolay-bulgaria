import { useEffect } from 'react';
import { useTranslation } from 'react-i18next';
import { useLocation } from 'react-router';

import { usePolicy } from '@/auth';
import { ErrorState, FormSkeleton, InfoNotice, PageHeader, PageStack } from '@/components/common';
import { useCurrentMember } from '@/data/hooks';
import { ParentRenewCards } from '@/features/legal/components/ParentRenewCard';

import { AccountInfoCard } from '../components/AccountInfoCard';
import { ChangePasswordForm } from '../components/ChangePasswordForm';
import { ConsentsCard } from '../components/ConsentsCard';
import { PersonalDetailsForm } from '../components/PersonalDetailsForm';
import { PhoneVerification } from '../components/PhoneVerification';
import { PrivacyForm } from '../components/PrivacyForm';
import { ProfileLinksCard } from '../components/ProfileLinksCard';
import { ProfileSummaryCard } from '../components/ProfileSummaryCard';

/** Scrolls to the section named by the URL hash once the cards exist. */
function useScrollToHash(ready: boolean) {
  const { hash } = useLocation();
  useEffect(() => {
    if (!ready || !hash) return;
    const target = document.getElementById(decodeURIComponent(hash.slice(1)));
    target?.scrollIntoView({ block: 'start' });
  }, [ready, hash]);
}

/** Own profile: details, phone, privacy, password, consents and account info. */
export default function ProfilePage() {
  const { t } = useTranslation();
  const query = useCurrentMember();
  const member = query.data;
  const policy = usePolicy();
  const canEdit = member
    ? policy.canEditMemberProfile({ userId: member.userId, chapterId: member.chapterId })
    : false;
  useScrollToHash(!!member);

  return (
    <PageStack>
      <PageHeader title={t('nav.profile')} description={t('profile.description')} />
      <ParentRenewCards />
      {query.isPending ? (
        <FormSkeleton fields={6} />
      ) : query.isError || !member ? (
        <ErrorState
          error={query.error}
          title={t('profile.errorTitle')}
          onRetry={() => void query.refetch()}
          isRetrying={query.isRefetching}
        />
      ) : (
        <div className="grid items-start gap-6 lg:grid-cols-2">
          {!canEdit ? (
            <InfoNotice tone="neutral" className="lg:col-span-2">
              {t('profile.readOnly')}
            </InfoNotice>
          ) : null}
          <div className="flex min-w-0 flex-col gap-6">
            <ProfileSummaryCard member={member} />
            <PersonalDetailsForm member={member} canEdit={canEdit} />
            <PhoneVerification member={member} canEdit={canEdit} />
            <PrivacyForm member={member} canEdit={canEdit} />
          </div>
          <div className="flex min-w-0 flex-col gap-6">
            <div id="security" className="flex scroll-mt-24 flex-col gap-6">
              <ChangePasswordForm />
              <AccountInfoCard member={member} />
            </div>
            <ConsentsCard member={member} />
            <ProfileLinksCard />
          </div>
        </div>
      )}
    </PageStack>
  );
}
