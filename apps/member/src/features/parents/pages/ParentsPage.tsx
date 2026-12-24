import { useTranslation } from 'react-i18next';

import { PageHeader } from '@/components/common/PageHeader';

/** The parents' section (M2g.9). Placeholder of the M2g.0 shared commit; M2g.9 builds the page. */
export default function ParentsPage() {
  const { t } = useTranslation();
  return <PageHeader title={t('nav.parents')} />;
}
