import { DownloadIcon } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';

import { ConfirmDialog } from '@/components/common';
import { Button } from '@/components/ui/button';
import { errorMessageKey } from '@/data/errors';
import { useExportDues } from '@/data/hooks';
import type { DuesExportKind, DuesOverviewQuery } from '@/domain/types/dues';
import { toSofiaDateKey } from '@/i18n/public';
import { clock } from '@/lib/clock';

import { BOM, duesCsv, EXPORT_CAP } from '../lib/csv';
import { downloadBlob } from '../lib/download';

/**
 * "Balances (CSV)" or "Payments (CSV)": warns that the file holds names and amounts, then asks the repository for the rows
 * (which writes the audit entry) and only then builds the file in the browser.
 */
export function ExportButton({
  kind,
  filter,
}: {
  kind: DuesExportKind;
  filter?: DuesOverviewQuery;
}) {
  const { t } = useTranslation();
  const exportDues = useExportDues();
  return (
    <ConfirmDialog
      trigger={
        <Button type="button" variant="outline">
          <DownloadIcon aria-hidden="true" />
          {t(`treasury.export.button.${kind}`)}
        </Button>
      }
      title={t(`treasury.export.title.${kind}`)}
      description={t('treasury.export.description', { count: EXPORT_CAP })}
      confirmLabel={t('treasury.export.confirm')}
      pendingLabel={t('treasury.export.pending')}
      onConfirm={async () => {
        try {
          const result = await exportDues.mutateAsync({ kind, filter });
          const blob = new Blob([BOM + duesCsv(result.rows)], { type: 'text/csv;charset=utf-8' });
          downloadBlob(blob, `dues-${kind}-${toSofiaDateKey(clock.now())}.csv`);
          toast.success(t('treasury.export.done', { count: result.rows.length }));
        } catch (error) {
          const { key, params } = errorMessageKey(error);
          toast.error(t(key, params));
          throw error;
        }
      }}
    >
      <ul className="list-disc space-y-1 pl-5 text-sm">
        <li>{t('treasury.export.personal')}</li>
        <li>{t('treasury.export.recorded')}</li>
      </ul>
    </ConfirmDialog>
  );
}
