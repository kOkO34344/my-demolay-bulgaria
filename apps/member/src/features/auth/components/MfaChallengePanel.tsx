import { useTranslation } from 'react-i18next';

import { useChallengeMfa } from '@/data/hooks';

import { MfaCodeForm } from './MfaCodeForm';

/** The code step after the password, for a member who has an enrolled authenticator app. */
export function MfaChallengePanel() {
  const { t } = useTranslation();
  const challenge = useChallengeMfa();
  return (
    <div className="flex flex-col gap-5">
      <p className="text-muted-foreground">{t('mfa.challenge.description')}</p>
      <MfaCodeForm
        submitLabel={t('mfa.challenge.submit')}
        submittingLabel={t('mfa.challenge.submitting')}
        onSubmit={(code) => challenge.mutateAsync(code)}
      />
      <p className="text-sm text-muted-foreground">{t('mfa.challenge.lostPhone')}</p>
    </div>
  );
}
