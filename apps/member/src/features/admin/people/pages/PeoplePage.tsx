/**
 * People (`/admin/people`, guard `person.read`): the registry of people as a table (cards on
 * phones), filters and the open drawer in the URL (`?person=` so Back closes it), a "No email" view,
 * and the dialogs for editing and wave assignment. No export lives here: statistics are another
 * spec's. Rendered inside AdminLayout, which owns the page <h1>, so this page starts at <h2>.
 */
import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useSearchParams } from 'react-router';

import { useCan } from '@/auth';
import { PermissionDenied } from '@/components/common/PermissionDenied';
import { PageStack, Section } from '@/components/common/Section';
import { useChapters, usePeople } from '@/data/hooks';
import type { ID } from '@/domain';

import { PeopleFilters } from '../components/PeopleFilters';
import { PeopleTable } from '../components/PeopleTable';
import { PersonDrawer } from '../components/PersonDrawer';
import { PersonEditDialog } from '../components/PersonEditDialog';
import { WaveAssignDialog } from '../components/WaveAssignDialog';
import {
  DEFAULT_PEOPLE_URL_STATE,
  hasActivePeopleFilters,
  parsePeopleQuery,
  serializePeopleQuery,
  toPersonQuery,
  type PeopleUrlState,
} from '../peopleQuery';

export default function PeoplePage() {
  const { t } = useTranslation();
  const allowed = useCan('person.read');
  const [params, setParams] = useSearchParams();
  const state = useMemo(() => parsePeopleQuery(params), [params]);
  const chapters = useChapters({ enabled: allowed });
  const people = usePeople(toPersonQuery(state), { enabled: allowed });

  const [selected, setSelected] = useState<ID[]>([]);
  const [assigning, setAssigning] = useState<ID[] | null>(null);
  const [editing, setEditing] = useState<{ id: ID; emailOnly: boolean } | null>(null);

  if (!allowed) return <PermissionDenied />;

  const update = (patch: Partial<PeopleUrlState>, options?: { replace?: boolean }) =>
    setParams(serializePeopleQuery({ ...state, ...patch }), { replace: true, ...options });
  const changeFilters = (patch: Partial<PeopleUrlState>) => {
    setSelected([]);
    update({ ...patch, page: 1 });
  };
  const clearFilters = () => changeFilters({ ...DEFAULT_PEOPLE_URL_STATE, person: state.person });
  const active = hasActivePeopleFilters(state);
  const total = people.data?.total;

  return (
    <>
      <Section title={t('nav.admin.people')} description={t('adminPeople.description')}>
        <PageStack>
          <PeopleFilters
            state={state}
            onChange={changeFilters}
            onClear={clearFilters}
            active={active}
            chapters={chapters.data ?? []}
          />
          <p role="status" className="text-sm text-muted-foreground">
            {total === undefined ? '' : t('adminPeople.count', { count: total })}
          </p>
          {state.view === 'noEmail' ? (
            <p className="text-sm text-muted-foreground">{t('adminPeople.noEmailHelp')}</p>
          ) : null}
          <PeopleTable
            page={people.data}
            isLoading={people.isPending}
            error={people.error}
            onRetry={() => void people.refetch()}
            filtersActive={active}
            onClearFilters={clearFilters}
            onPageChange={(page) => update({ page })}
            onOpen={(person) => update({ person }, { replace: false })}
            selectedIds={selected}
            onSelectionChange={setSelected}
            onAssignWave={setAssigning}
            noEmailView={state.view === 'noEmail'}
            onAddEmail={(id) => setEditing({ id, emailOnly: true })}
          />
        </PageStack>
      </Section>
      <PersonDrawer
        personId={state.person}
        onClose={() => update({ person: null }, { replace: true })}
        onEdit={(id) => setEditing({ id, emailOnly: false })}
        onAssignWave={setAssigning}
      />
      {assigning ? (
        <WaveAssignDialog
          ids={assigning}
          onClose={() => setAssigning(null)}
          onDone={() => setSelected([])}
        />
      ) : null}
      {editing ? (
        <PersonEditDialog
          personId={editing.id}
          emailOnly={editing.emailOnly}
          onClose={() => setEditing(null)}
        />
      ) : null}
    </>
  );
}
