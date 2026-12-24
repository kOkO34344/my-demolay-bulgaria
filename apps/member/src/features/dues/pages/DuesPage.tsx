import { HistoryIcon } from 'lucide-react';
import { useCallback } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useSearchParams } from 'react-router';

import { useSubject } from '@/auth';
import {
  DetailSkeleton,
  ErrorState,
  InfoNotice,
  PageHeader,
  PageStack,
  SectionCard,
} from '@/components/common';
import { Button } from '@/components/ui/button';
import { useMyDues } from '@/data/hooks';
import { bankReference, monthStart } from '@/domain/rules/dues';
import type { MyDues } from '@/domain/types/dues';
import { toSofiaDateKey, useFormatters, useLocalized } from '@/i18n/public';
import { clock } from '@/lib/clock';
import { paths } from '@/lib/routes';

import { BalanceCard } from '../components/BalanceCard';
import { ChargeList } from '../components/ChargeList';
import { CheckoutReturn } from '../components/CheckoutReturn';
import { ChildSelect } from '../components/ChildSelect';
import { HowToPay } from '../components/HowToPay';
import { PaymentHistory } from '../components/PaymentHistory';
import { PlanForm } from '../components/PlanForm';
import { useCheckoutReturn } from '../lib/checkoutReturn';
import { usePayerTarget, voiceOf } from '../lib/payer';

/**
 * The reference a transfer should carry: the oldest unpaid charge's, else the month that comes next (the current month
 * or the first month of dues, whichever is later), so a payment ahead is matched too. Null without a DeM ID.
 */
function transferReference(dues: MyDues, today: string): string | null {
  if (dues.nextCharge?.reference) return dues.nextCharge.reference;
  if (!dues.subject.demId) return null;
  const month = monthStart(today);
  return bankReference(
    dues.subject.demId,
    month > dues.settings.startMonth ? month : dues.settings.startMonth,
  );
}

/**
 * `/dues` (M2f.3): what the member, or the parent of a member, owes and how to pay. A parent with more than one child
 * picks the child; seniors and advisors owe nothing in the app and see the link to their old debts when they have some.
 */
export default function DuesPage() {
  const { t } = useTranslation();
  const fmt = useFormatters();
  const { text } = useLocalized();
  const subject = useSubject();
  const [params, setParams] = useSearchParams();
  const { person, children } = usePayerTarget();
  const dues = useMyDues(person);
  const checkout = useCheckoutReturn();
  const refetch = dues.refetch;
  const poll = useCallback(() => void refetch(), [refetch]);

  const header = (data?: MyDues) => (
    <PageHeader
      title={t('nav.dues')}
      description={
        data && data.payerIs === 'parent'
          ? t('duesPage.descriptionFor', { name: text(data.subject.displayName) })
          : t('duesPage.description')
      }
    />
  );

  if (dues.isPending)
    return (
      <>
        {header()}
        <DetailSkeleton />
      </>
    );
  if (dues.error)
    return (
      <>
        {header()}
        <ErrorState error={dues.error} onRetry={poll} />
      </>
    );

  const data = dues.data;
  const today = toSofiaDateKey(clock.now());
  const beforeStart = today < data.settings.startMonth;
  const voice = voiceOf(data.payerIs);
  const ownAdvisor = data.payerIs === 'self' && subject?.memberType === 'advisor';
  const oldDebts = data.balances.legacy !== null;
  const oldLink = oldDebts ? (
    <Button asChild variant="outline">
      <Link to={paths.duesOld(person && data.payerIs === 'parent' ? { person } : undefined)}>
        <HistoryIcon aria-hidden="true" />
        {t('duesPage.old.link')}
      </Link>
    </Button>
  ) : null;

  return (
    <>
      {header(data)}
      <PageStack>
        {children.length > 1 && person && (
          <ChildSelect
            childIds={children}
            value={person}
            onChange={(id) => {
              const next = new URLSearchParams(params);
              next.set('person', id);
              setParams(next);
            }}
          />
        )}
        {checkout && (
          <CheckoutReturn outcome={checkout} payments={data.payments} today={today} onPoll={poll} />
        )}
        {!data.owesDues ? (
          <>
            <InfoNotice tone="neutral" title={t('duesPage.notOwed.title', voice)}>
              {ownAdvisor ? t('duesPage.notOwed.advisor') : t('duesPage.notOwed.body', voice)}
            </InfoNotice>
            {oldLink && <div>{oldLink}</div>}
            {data.payments.length > 0 && <PaymentHistory payments={data.payments} />}
          </>
        ) : (
          <>
            {beforeStart && (
              <InfoNotice
                tone="info"
                title={t('duesPage.startsIn', {
                  month: fmt.monthYear(`${data.settings.startMonth}T12:00:00Z`),
                })}
              >
                {t('duesPage.startsInBody', voice)}
              </InfoNotice>
            )}
            {data.demIdMissing && (
              <InfoNotice tone="warning">{t('duesPage.noDemId', voice)}</InfoNotice>
            )}
            {!beforeStart && <BalanceCard dues={data} />}
            {oldLink && <div>{oldLink}</div>}
            <PlanForm dues={data} person={person} />
            <HowToPay
              dues={data}
              person={person}
              ledger="current"
              reference={transferReference(data, today)}
            />
            <SectionCard title={t('duesPage.charges.title')} flush>
              <ChargeList charges={data.charges} />
            </SectionCard>
            <SectionCard title={t('duesPage.payments.title')} flush>
              <PaymentHistory payments={data.payments.filter((p) => p.ledger === 'current')} />
            </SectionCard>
          </>
        )}
      </PageStack>
    </>
  );
}
