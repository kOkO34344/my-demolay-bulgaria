import { LifeBuoyIcon, PlusIcon } from 'lucide-react';
import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useSearchParams } from 'react-router';

import { useCan, usePolicy } from '@/auth';
import { InfoNotice, PageHeader, PageStack, PermissionDenied } from '@/components/common';
import { Button } from '@/components/ui/button';
import { useTickets } from '@/data/hooks';
import { paths } from '@/lib/routes';

import { NewTicketDialog } from '../components/NewTicketDialog';
import { TicketDrawer } from '../components/TicketDrawer';
import { TicketFilters } from '../components/TicketFilters';
import { TicketList } from '../components/TicketList';
import {
  MINE_QUERY,
  defaultHelpdeskState,
  hasActiveHelpdeskFilters,
  parseHelpdeskQuery,
  serializeHelpdeskQuery,
  type HelpdeskUrlState,
} from '../helpdeskQuery';

/**
 * "Help": raise a ticket and follow your own tickets. The thread opens in a drawer
 * (`?ticket=<id>`). Everyone who may raise tickets sees only their own.
 */
export default function HelpdeskPage() {
  const { t } = useTranslation();
  const allowed = useCan('helpdesk.create');
  const policy = usePolicy();
  const [params, setParams] = useSearchParams();
  const state = useMemo(() => parseHelpdeskQuery(params, 'mine'), [params]);
  const [newOpen, setNewOpen] = useState(false);
  const query = useTickets(MINE_QUERY, { enabled: allowed });

  const counts = useMemo(() => {
    if (!query.data) return {};
    const tally = { all: query.data.length, open: 0, answered: 0, closed: 0 };
    for (const ticket of query.data) tally[ticket.status] += 1;
    return tally;
  }, [query.data]);
  const visible = useMemo(
    () => query.data?.filter((ticket) => state.status === 'all' || ticket.status === state.status),
    [query.data, state.status],
  );

  if (!allowed) return <PermissionDenied />;

  const update = (patch: Partial<HelpdeskUrlState>, options?: { replace?: boolean }) =>
    setParams(serializeHelpdeskQuery({ ...state, ...patch }, 'mine'), options);
  const clear = () =>
    update({ ...defaultHelpdeskState('mine'), ticket: state.ticket }, { replace: true });

  return (
    <>
      <PageHeader
        title={t('nav.helpdesk')}
        description={t('helpdesk.description')}
        actions={
          <>
            {policy.canAccessRoute('helpdeskQueue') ? (
              <Button asChild variant="outline">
                <Link to={paths.helpdeskQueue()}>
                  <LifeBuoyIcon aria-hidden="true" />
                  {t('helpdesk.openQueue')}
                </Link>
              </Button>
            ) : null}
            <Button onClick={() => setNewOpen(true)}>
              <PlusIcon aria-hidden="true" />
              {t('helpdesk.newTicket')}
            </Button>
          </>
        }
      />
      <PageStack>
        <InfoNotice tone="info" title={t('helpdesk.notice.title')}>
          <p>{t('helpdesk.notice.safety')}</p>
          <p className="mt-1">{t('helpdesk.notice.privacy')}</p>
        </InfoNotice>
        <TicketFilters
          scope="mine"
          state={state}
          onChange={(patch) => update(patch)}
          onClear={clear}
          counts={counts}
        />
        <TicketList
          scope="mine"
          tickets={visible}
          isLoading={query.isPending}
          error={query.error}
          onRetry={() => void query.refetch()}
          filtersActive={hasActiveHelpdeskFilters(state, 'mine')}
          onClearFilters={clear}
          onOpen={(ticket) => update({ ticket })}
        />
      </PageStack>
      <TicketDrawer
        ticketId={state.ticket}
        onClose={() => update({ ticket: null }, { replace: true })}
      />
      <NewTicketDialog
        open={newOpen}
        onOpenChange={setNewOpen}
        onCreated={(ticket) => update({ ticket })}
      />
    </>
  );
}
