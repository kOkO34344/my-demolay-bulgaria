import { useTranslation } from 'react-i18next';

import { DateTime, KeyValueList, SectionCard } from '@/components/common';
import type { CurrentMember } from '@/domain';

/** The login name (owner only), when the account was created and the last sign-in. */
export function AccountInfoCard({ member }: { member: CurrentMember }) {
  const { t } = useTranslation();
  const { account } = member;
  return (
    <SectionCard id="account" title={t('profile.account.title')} className="scroll-mt-24">
      <KeyValueList
        layout="stacked"
        items={[
          { id: 'username', label: t('profile.account.username'), value: account.username },
          {
            id: 'since',
            label: t('profile.account.memberSince'),
            value: <DateTime value={`${member.joinedAt}T12:00:00.000Z`} format="dateLong" />,
          },
          {
            id: 'lastSignIn',
            label: t('profile.account.lastSignIn'),
            value: account.lastLoginAt ? (
              <DateTime value={account.lastLoginAt} format="dateTime" />
            ) : (
              t('members.account.lastLoginNone')
            ),
          },
        ]}
      />
    </SectionCard>
  );
}
