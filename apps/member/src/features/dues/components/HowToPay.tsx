import { useTranslation } from 'react-i18next';

import { SectionCard } from '@/components/common';
import type { ID } from '@/domain';
import type { Ledger, MyDues } from '@/domain/types/dues';

import { BankDetails } from './BankDetails';
import { CardPayButton } from './CardPayButton';

export interface HowToPayProps {
  dues: MyDues;
  person: ID | undefined;
  ledger: Ledger;
  reference: string | null;
}

/** The two ways to pay: by card (hosted page) and by bank transfer with the reference. */
export function HowToPay({ dues, person, ledger, reference }: HowToPayProps) {
  const { t } = useTranslation();
  return (
    <SectionCard title={t('duesPage.howToPay.title')}>
      <div className="flex flex-col gap-6">
        <section className="flex flex-col gap-3" aria-labelledby="dues-card-heading">
          <h3 id="dues-card-heading" className="text-base font-semibold">
            {t('duesPage.card.title')}
          </h3>
          <CardPayButton dues={dues} person={person} ledger={ledger} />
        </section>
        <BankDetails reference={reference} payerIs={dues.payerIs} />
      </div>
    </SectionCard>
  );
}
