/**
 * Audit log (`/admin/audit`, system administrators): filters in the URL, a paginated table, an
 * entry drawer (`?entry=`) and a CSV export built in the browser. Rendered inside AdminLayout, which
 * owns the page <h1>, so this page starts at <h2>. Entries are never edited or deleted here.
 */
import { DownloadIcon } from 'lucide-react';
import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useSearchParams } from 'react-router';

import { useCan } from '@/auth';
import { PageStack, Section } from '@/components/common';
import { Button } from '@/components/ui/button';
import { useAuditLog, useChapters } from '@/data/hooks';
import { useLocalized } from '@/i18n/public';

import { AuditEntryDrawer } from '../audit/AuditEntryDrawer';
import { AuditExportDialog } from '../audit/AuditExportDialog';
import { AuditFilters } from '../audit/AuditFilters';
import { AuditTable } from '../audit/AuditTable';
import {
  DEFAULT_AUDIT_URL_STATE,
  hasActiveAuditFilters,
  parseAuditQuery,
  serializeAuditQuery,
  toAuditQuery,
  type AuditEntryLike,
  type AuditUrlState,
} from '../audit/auditView';

export default function AdminAuditPage() {
  const { t } = useTranslation();
  const { text } = useLocalized();
  const [params, setParams] = useSearchParams();
  const state = useMemo(() => parseAuditQuery(params), [params]);
  const canExport = useCan('audit.read.national');
  const chapters = useChapters();
  const [exportOpen, setExportOpen] = useState(false);
  const [exported, setExported] = useState<number | null>(null);

  const query = toAuditQuery(state);
  const audit = useAuditLog(query ?? {}, { enabled: query !== null });
  const rows = (audit.data?.items ?? []) as AuditEntryLike[];
  const total = query === null ? 0 : audit.data?.total;

  const update = (patch: Partial<AuditUrlState>, options?: { replace?: boolean }) => {
    setParams(serializeAuditQuery({ ...state, ...patch }), { replace: true, ...options });
  };
  const changeFilters = (patch: Partial<AuditUrlState>) => {
    setExported(null);
    update({ ...patch, page: 1 });
  };
  const clearFilters = () => changeFilters({ ...DEFAULT_AUDIT_URL_STATE, entry: state.entry });

  const actorName = state.actor
    ? (() => {
        const person = rows.find((row) => row.actor?.id === state.actor)?.actor;
        return person ? text(person.displayName) : null;
      })()
    : null;

  const exportQuery = toAuditQuery(state, false);
  const canStartExport = canExport && exportQuery !== null && (total ?? 0) > 0;

  return (
    <>
      <Section
        title={t('nav.admin.audit')}
        description={t('adminAudit.description')}
        actions={
          canExport ? (
            <Button
              variant="outline"
              disabled={!canStartExport}
              onClick={() => setExportOpen(true)}
            >
              <DownloadIcon aria-hidden="true" />
              {t('adminAudit.export.button')}
            </Button>
          ) : null
        }
      >
        <PageStack>
          <AuditFilters
            state={state}
            onChange={changeFilters}
            onClear={clearFilters}
            chapters={chapters.data ?? []}
            actorName={actorName}
          />
          <p role="status" className="text-sm text-muted-foreground">
            {total === undefined ? '' : t('adminAudit.count', { count: total })}
            {state.actor
              ? ` ${t('adminAudit.filters.actorApplied', { name: actorName ?? t('adminAudit.filters.unknownActor') })}`
              : ''}
            {exported !== null ? ` ${t('adminAudit.export.done', { count: exported })}` : ''}
          </p>
          <AuditTable
            page={query === null ? undefined : audit.data}
            isLoading={query !== null && audit.isPending}
            error={audit.error}
            onRetry={() => void audit.refetch()}
            filtersActive={hasActiveAuditFilters(state)}
            onClearFilters={clearFilters}
            onPageChange={(page) => update({ page })}
            onOpen={(entry) => update({ entry }, { replace: false })}
            onFilterActor={(actor) => changeFilters({ actor })}
          />
        </PageStack>
      </Section>
      <AuditEntryDrawer
        entryId={state.entry}
        rows={rows}
        onClose={() => update({ entry: null }, { replace: true })}
      />
      {exportQuery ? (
        <AuditExportDialog
          open={exportOpen}
          onOpenChange={setExportOpen}
          query={exportQuery}
          total={total ?? 0}
          onExported={setExported}
        />
      ) : null}
    </>
  );
}
