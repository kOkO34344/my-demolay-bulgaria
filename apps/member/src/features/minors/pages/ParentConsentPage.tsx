import { useTranslation } from 'react-i18next';

import { PageHeader, PageStack } from '@/components/common';

import { ParentConsentStep } from '../components/ParentConsentStep';

/** The parent's consent screen on its own. Inside the welcome wizard the step is used directly. */
export default function ParentConsentPage() {
  const { t } = useTranslation();
  return (
    <PageStack>
      <PageHeader title={t('minors.parent.title')} />
      <ParentConsentStep />
    </PageStack>
  );
}
