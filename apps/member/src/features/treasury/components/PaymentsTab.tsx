import { useState } from 'react';
import { useTranslation } from 'react-i18next';

import { InfoNotice } from '@/components/common';
import { Button } from '@/components/ui/button';

import { ExportButton } from './ExportButton';
import { RecordPaymentDialog } from './RecordPaymentDialog';

/**
 * Recording payments and the payments export. The repository has no journal of all payments yet, so each person's
 * payments (with their receipts, and voiding for national Treasurers) are in the person's ledger on the Members tab.
 */
export function PaymentsTab({
  recordsAny,
  chapter,
  onOpenMembers,
}: {
  recordsAny: boolean;
  chapter: string | null;
  onOpenMembers: () => void;
}) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap gap-2">
        {recordsAny && (
          <Button type="button" onClick={() => setOpen(true)}>
            {t('treasury.record.open')}
          </Button>
        )}
        <ExportButton kind="payments" filter={chapter ? { chapterId: chapter } : undefined} />
      </div>
      <InfoNotice tone="neutral">
        <p>{recordsAny ? t('treasury.payments.howRecord') : t('treasury.payments.readOnly')}</p>
        <p className="mt-2">{t('treasury.payments.perPerson')}</p>
        <Button
          type="button"
          variant="link"
          className="h-auto min-h-11 px-0"
          onClick={onOpenMembers}
        >
          {t('treasury.payments.openMembers')}
        </Button>
      </InfoNotice>
      {recordsAny && <RecordPaymentDialog open={open} onOpenChange={setOpen} />}
    </div>
  );
}
