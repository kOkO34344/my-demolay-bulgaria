import { useTranslation } from 'react-i18next';

/** Usage dashboards (M2g.4). Placeholder of the M2g.0 shared commit; M2g.4 builds the page. */
export default function AdminUsagePage() {
  const { t } = useTranslation();
  return <h2 className="text-xl font-semibold">{t('nav.admin.usage')}</h2>;
}
