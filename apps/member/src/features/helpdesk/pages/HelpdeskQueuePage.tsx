import { useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useSearchParams } from 'react-router';

import { useCan } from '@/auth';
import { PageHeader, PageStack, PermissionDenied } from '@/components/common';
import { Button } from '@/components/ui/button';
import { useTicketQueueCounts, useTickets } from '@/data/hooks';
import { paths } from '@/lib/routes';

import { TicketDrawer } from '../components/TicketDrawer';
import { TicketFilters } from '../components/TicketFilters';
import { TicketList } from '../components/TicketList';
import {
  defaultHelpdeskState,
  hasActiveHelpdeskFilters,
  parseHelpdeskQuery,
  serializeHelpdeskQuery,
  toQueueQuery,
  type HelpdeskUrlState,
} from '../helpdeskQuery';

/**
 * The answering queue for holders of `helpdesk.answer`: open tickets first, the longest-waiting at
 * the top. Status, category and text search live in the URL; the thread opens in a drawer
 * (`?ticket=<id>`), where the reply form is.
 */
export default function HelpdeskQueuePage() {
  const { t } = useTranslation();
  const allowed = useCan('helpdesk.answer');
  const [params, setParams] = useSearchParams();
  const state = useMemo(() => parseHelpdeskQuery(params, 'queue'), [params]);
  const tickets = useTickets(toQueueQuery(state), { enabled: allowed });
  const counts = useTicketQueueCounts({ enabled: allowed });

  if (!allowed) return <PermissionDenied />;

  const update = (patch: Partial<HelpdeskUrlState>, options?: { replace?: boolean }) =>
    setParams(serializeHelpdeskQuery({ ...state, ...patch }, 'queue'), options);
  const clear = () =>
    update({ ...defaultHelpdeskState('queue'), ticket: state.ticket }, { replace: true });

  return (
    <>
      <PageHeader
        title={t('nav.helpdeskQueue')}
        description={t('helpdesk.queue.description')}
        actions={
          <Button asChild variant="outline">
            <Link to={paths.helpdesk()}>{t('helpdesk.queue.backToHelp')}</Link>
          </Button>
        }
      />
      <PageStack>
        <p role="status" className="text-sm font-medium">
          {counts.data
            ? t('helpdesk.queue.counts', { open: counts.data.open, answered: counts.data.answered })
            : ''}
        </p>
        <TicketFilters
          scope="queue"
          state={state}
          onChange={(patch) => update(patch)}
          onClear={clear}
          counts={{ open: counts.data?.open, answered: counts.data?.answered }}
        />
        <p role="status" className="sr-only">
          {tickets.data ? t('helpdesk.queue.results', { count: tickets.data.length }) : ''}
        </p>
        <TicketList
          scope="queue"
          tickets={tickets.data}
          isLoading={tickets.isPending}
          error={tickets.error}
          onRetry={() => void tickets.refetch()}
          filtersActive={hasActiveHelpdeskFilters(state, 'queue')}
          onClearFilters={clear}
          onOpen={(ticket) => update({ ticket })}
        />
      </PageStack>
      <TicketDrawer
        ticketId={state.ticket}
        onClose={() => update({ ticket: null }, { replace: true })}
      />
    </>
  );
}
