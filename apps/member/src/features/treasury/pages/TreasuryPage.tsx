import { useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { useSearchParams } from 'react-router';

import { InfoNotice, PageHeader, PageStack, ResponsiveTabs } from '@/components/common';

import { MembersTab } from '../components/MembersTab';
import { OverviewTab } from '../components/OverviewTab';
import { PaymentsTab } from '../components/PaymentsTab';
import { PersonDrawer } from '../components/PersonDrawer';
import { SettingsTab } from '../components/SettingsTab';
import { useTreasuryAbilities } from '../lib/scope';
import {
  parseTreasuryQuery,
  serializeTreasuryQuery,
  type TreasuryTab,
  type TreasuryUrlState,
} from '../lib/treasuryQuery';

/**
 * `/treasury` (M2f.4): dues oversight for the National Treasurer, the admins and sysadmins (the whole country) and for
 * chapter Treasurers and Chairmen (their chapter; Chairmen read only). Tabs, filters and the open ledger live in the URL.
 */
export default function TreasuryPage() {
  const { t } = useTranslation();
  const [params, setParams] = useSearchParams();
  const state = useMemo(() => parseTreasuryQuery(params), [params]);
  const { readsAll, recordsAny, manages } = useTreasuryAbilities();

  const update = (patch: Partial<TreasuryUrlState>, options?: { replace?: boolean }) =>
    setParams(serializeTreasuryQuery({ ...state, ...patch }), options);

  const tabs: Array<{ value: TreasuryTab; label: string; content: React.ReactNode }> = [
    {
      value: 'overview',
      label: t('treasury.tabs.overview'),
      content: (
        <OverviewTab
          state={state}
          readsAll={readsAll}
          onChange={(p) => update(p, { replace: true })}
        />
      ),
    },
    {
      value: 'members',
      label: t('treasury.tabs.members'),
      content: (
        <MembersTab state={state} readsAll={readsAll} mode="all" onChange={(p) => update(p)} />
      ),
    },
    {
      value: 'payments',
      label: t('treasury.tabs.payments'),
      content: (
        <PaymentsTab
          state={state}
          readsAll={readsAll}
          recordsAny={recordsAny}
          onChange={(p) => update(p)}
        />
      ),
    },
    {
      value: 'old',
      label: t('treasury.tabs.old'),
      content: (
        <div className="flex flex-col gap-4">
          <InfoNotice tone="neutral">{t('treasury.old.apart')}</InfoNotice>
          <MembersTab state={state} readsAll={readsAll} mode="old" onChange={(p) => update(p)} />
        </div>
      ),
    },
    {
      value: 'settings',
      label: t('treasury.tabs.settings'),
      content: <SettingsTab manages={manages} />,
    },
  ];

  return (
    <>
      <PageHeader
        title={t('nav.treasury')}
        description={
          readsAll ? t('treasury.descriptionNational') : t('treasury.descriptionChapter')
        }
      />
      <PageStack>
        <ResponsiveTabs
          tabs={tabs}
          value={state.tab}
          onValueChange={(tab) =>
            update({ tab, page: 1, state: null, q: '', method: null, payment: null, ledger: null })
          }
          label={t('treasury.tabs.label')}
        />
      </PageStack>
      <PersonDrawer
        person={state.person}
        onClose={() => update({ person: null }, { replace: true })}
      />
    </>
  );
}
