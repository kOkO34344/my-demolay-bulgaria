import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';

import { ConfirmDialog } from '@/components/common';
import { useExportAudit } from '@/data/hooks';
import type { AuditQuery } from '@/domain';
import { toCsv } from '@/domain/rules/csvWrite';
import { toSofiaDateKey, useLocale } from '@/i18n/public';
import { clock } from '@/lib/clock';

import { auditCsvFilename, buildAuditCsvRows } from './auditView';
import { downloadBlob } from './download';

const EXPORT_CAP = 5000;
const BOM = '﻿';

export interface AuditExportDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** The current filter, without paging. */
  query: AuditQuery;
  /** Entries that match the filter (the cap is applied here for the text). */
  total: number;
  /** Called with the number of exported entries once the file has been handed to the browser. */
  onExported: (count: number) => void;
}

/**
 * Confirms and runs the export: the repository returns the entries (and audits the export), the CSV
 * is built here, in the browser, and handed to `downloadBlob`.
 */
export function AuditExportDialog({
  open,
  onOpenChange,
  query,
  total,
  onExported,
}: AuditExportDialogProps) {
  const { t } = useTranslation();
  const { lang } = useLocale();
  const exportAudit = useExportAudit();

  const confirm = async () => {
    const entries = await exportAudit.mutateAsync(query);
    const csv = BOM + toCsv(buildAuditCsvRows(entries, t, lang));
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8' });
    downloadBlob(blob, auditCsvFilename(toSofiaDateKey(clock.now())));
    toast.success(t('adminAudit.export.done', { count: entries.length }));
    onExported(entries.length);
  };

  return (
    <ConfirmDialog
      open={open}
      onOpenChange={onOpenChange}
      title={t('adminAudit.export.title')}
      description={t('adminAudit.export.description', { count: Math.min(total, EXPORT_CAP) })}
      confirmLabel={t('adminAudit.export.confirm')}
      pendingLabel={t('adminAudit.export.pending')}
      onConfirm={confirm}
    >
      <ul className="list-disc space-y-1 pl-5 text-sm">
        <li>{t('adminAudit.export.cap')}</li>
        <li>{t('adminAudit.export.personal')}</li>
        <li>{t('adminAudit.export.recorded')}</li>
      </ul>
    </ConfirmDialog>
  );
}
