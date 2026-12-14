import { ScrollTextIcon } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router';

import { usePolicy } from '@/auth';
import {
  DateTime,
  EmptyState,
  KeyValueList,
  RoleBadge,
  ScopeBadge,
  SideDrawer,
  useChapterName,
  type KeyValueItem,
} from '@/components/common';
import { Skeleton } from '@/components/ui/skeleton';
import { useAuditEntry, useEntityAudit } from '@/data/hooks';
import { ENTITY_TYPES, type EntityType } from '@/domain';
import { useLocale, useLocalized } from '@/i18n/public';

import {
  auditActionLabel,
  auditActorRoleLabel,
  auditEntityLabel,
  auditMetadataRows,
  auditScopeLabel,
  entityLink,
  isKnownRole,
  isKnownScopeLevel,
  renderAuditSummary,
  type AuditEntryLike,
} from './auditView';

const HISTORY_SHOWN = 20;

export interface AuditEntryDrawerProps {
  /** `?entry=` id, or null (closed). */
  entryId: string | null;
  /** Rows of the page in view, so a click does not need another request. */
  rows: readonly AuditEntryLike[];
  onClose: () => void;
}

/** Detail panel of one audit entry. Metadata is shown through the allowlist only. */
export function AuditEntryDrawer({ entryId, rows, onClose }: AuditEntryDrawerProps) {
  const { t } = useTranslation();
  const inView = entryId ? rows.find((row) => row.id === entryId) : undefined;
  const lookup = useAuditEntry(entryId, { enabled: !!entryId && !inView });
  const entry: AuditEntryLike | null | undefined = inView ?? lookup.data;
  const loading = !inView && lookup.isPending && !!entryId;

  return (
    <SideDrawer
      open={entryId !== null}
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
      title={t('adminAudit.drawer.title')}
      description={entry ? auditActionLabel(entry.action, t) : undefined}
    >
      {loading ? (
        <div className="flex flex-col gap-3" aria-busy="true">
          <Skeleton className="h-6 w-2/3" />
          <Skeleton className="h-6 w-full" />
          <Skeleton className="h-6 w-1/2" />
        </div>
      ) : entry ? (
        <EntryDetails entry={entry} />
      ) : (
        <EmptyState
          icon={ScrollTextIcon}
          title={t('adminAudit.drawer.notFoundTitle')}
          description={t('adminAudit.drawer.notFoundDescription')}
        />
      )}
    </SideDrawer>
  );
}

function EntryDetails({ entry }: { entry: AuditEntryLike }) {
  const { t } = useTranslation();
  const { lang } = useLocale();
  const { text } = useLocalized();
  const policy = usePolicy();
  const chapterName = useChapterName();

  const roleLabel = auditActorRoleLabel(entry.actorRole, t);
  const link = entityLink(entry, policy.canAccessRoute);
  const metadata = auditMetadataRows(entry, t);

  const items: KeyValueItem[] = [
    {
      id: 'time',
      label: t('adminAudit.drawer.time'),
      value: <DateTime value={entry.at} format="dateTime" />,
    },
    {
      id: 'actor',
      label: t('adminAudit.drawer.actor'),
      value: entry.actor ? text(entry.actor.displayName) : t('adminAudit.system'),
    },
    {
      id: 'role',
      label: t('adminAudit.drawer.actorRole'),
      value:
        entry.actorRole && isKnownRole(entry.actorRole) ? (
          <RoleBadge role={entry.actorRole} />
        ) : (
          roleLabel
        ),
    },
    {
      id: 'action',
      label: t('adminAudit.drawer.action'),
      value: (
        <span className="flex flex-col sm:items-end">
          <span>{auditActionLabel(entry.action, t)}</span>
          <span className="text-xs font-normal text-muted-foreground">{entry.action}</span>
        </span>
      ),
    },
    {
      id: 'summary',
      label: t('adminAudit.drawer.summary'),
      value: renderAuditSummary(entry.summary, t, lang),
    },
    {
      id: 'entityType',
      label: t('adminAudit.drawer.entityType'),
      value: auditEntityLabel(entry.entityType, t),
    },
    {
      id: 'entityId',
      label: t('adminAudit.drawer.entityId'),
      value: entry.entityId ? <span className="font-mono text-xs">{entry.entityId}</span> : null,
    },
    {
      id: 'chapter',
      label: t('adminAudit.drawer.chapter'),
      value: entry.chapterId
        ? (chapterName(entry.chapterId) ?? entry.chapterId)
        : t('adminAudit.filters.national'),
    },
    {
      id: 'scope',
      label: t('adminAudit.drawer.scope'),
      value: isKnownScopeLevel(entry.scope) ? (
        <ScopeBadge scope={{ level: entry.scope }} />
      ) : (
        auditScopeLabel(entry.scope, t)
      ),
    },
  ];

  return (
    <div className="flex flex-col gap-6">
      <KeyValueList items={items} />
      <section aria-labelledby="audit-drawer-details" className="flex flex-col gap-2">
        <h3 id="audit-drawer-details" className="font-heading text-base font-bold">
          {t('adminAudit.drawer.details')}
        </h3>
        {metadata.length > 0 ? (
          <KeyValueList
            items={metadata.map((row) => ({ id: row.key, label: row.label, value: row.value }))}
          />
        ) : (
          <p className="text-sm text-muted-foreground">{t('adminAudit.drawer.noDetails')}</p>
        )}
      </section>
      {link ? (
        <Link to={link} className="text-sm font-medium underline underline-offset-4 focus-ring">
          {t('adminAudit.drawer.openItem')}
        </Link>
      ) : null}
      <EntityHistory entry={entry} />
    </div>
  );
}

function EntityHistory({ entry }: { entry: AuditEntryLike }) {
  const { t } = useTranslation();
  const { lang } = useLocale();
  const known = (ENTITY_TYPES as readonly string[]).includes(entry.entityType);
  const history = useEntityAudit(
    known ? (entry.entityType as EntityType) : 'audit',
    known && entry.entityId ? entry.entityId : null,
  );
  if (!known || !entry.entityId) return null;
  const items = history.data ?? [];
  return (
    <section aria-labelledby="audit-drawer-history" className="flex flex-col gap-2">
      <h3 id="audit-drawer-history" className="font-heading text-base font-bold">
        {t('adminAudit.drawer.history')}
      </h3>
      {history.isError ? (
        <p role="alert" className="text-sm text-destructive">
          {t('adminAudit.drawer.historyError')}
        </p>
      ) : history.isPending ? (
        <Skeleton className="h-6 w-full" />
      ) : (
        <>
          <p className="text-xs text-muted-foreground">
            {t('adminAudit.drawer.historyCount', {
              count: items.length,
              shown: Math.min(items.length, HISTORY_SHOWN),
            })}
          </p>
          <ul className="flex flex-col divide-y text-sm">
            {items.slice(0, HISTORY_SHOWN).map((item) => (
              <li key={item.id} className="flex flex-col gap-0.5 py-2 first:pt-0">
                <span className="text-xs text-muted-foreground">
                  <DateTime value={item.at} format="dateTime" />
                </span>
                <span>{renderAuditSummary(item.summary, t, lang)}</span>
              </li>
            ))}
          </ul>
        </>
      )}
    </section>
  );
}
