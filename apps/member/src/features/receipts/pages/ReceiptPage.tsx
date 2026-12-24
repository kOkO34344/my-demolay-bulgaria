import { PrinterIcon } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { useParams } from 'react-router';

import { useCan } from '@/auth';
import { DetailSkeleton, ErrorState, PageHeader, PageStack } from '@/components/common';
import { Button } from '@/components/ui/button';
import { useReceipt } from '@/data/hooks';
import { paths } from '@/lib/routes';

import { ReceiptSheet } from '../components/ReceiptSheet';
import '../receipt.css';

/**
 * `/dues/receipt/:paymentId` (M2f.8): the numbered receipt of one payment, printable on A4 in Bulgarian and English. The
 * repository decides who may open it (the payer set, a Treasurer or a reader in scope); anyone else sees "not found".
 */
export default function ReceiptPage() {
  const { t } = useTranslation();
  const { paymentId } = useParams();
  const receipt = useReceipt(paymentId);
  const payer = useCan('payment.pay');

  const header = (
    <div className="receipt-no-print">
      <PageHeader
        title={t('receipts.title')}
        description={receipt.data ? receipt.data.number : undefined}
        backLink={
          payer
            ? { to: paths.dues(), label: t('receipts.backToDues') }
            : { to: paths.treasury(), label: t('receipts.backToTreasury') }
        }
        actions={
          receipt.data ? (
            <Button type="button" onClick={() => window.print()}>
              <PrinterIcon aria-hidden="true" />
              {t('receipts.print')}
            </Button>
          ) : undefined
        }
      />
    </div>
  );

  if (receipt.isPending)
    return (
      <>
        {header}
        <DetailSkeleton />
      </>
    );
  if (receipt.error)
    return (
      <>
        {header}
        <ErrorState error={receipt.error} onRetry={() => void receipt.refetch()} />
      </>
    );

  return (
    <>
      {header}
      <PageStack>
        <ReceiptSheet receipt={receipt.data} />
      </PageStack>
    </>
  );
}
