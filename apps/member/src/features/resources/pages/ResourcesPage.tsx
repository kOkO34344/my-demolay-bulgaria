import { FileTextIcon, PlusIcon, SearchXIcon } from 'lucide-react';
import { lazy, Suspense, useCallback, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useSearchParams } from 'react-router';
import { toast } from 'sonner';

import { usePolicy } from '@/auth';
import { ConfirmDialog } from '@/components/common/ConfirmDialog';
import { EmptyState } from '@/components/common/EmptyState';
import { ErrorState } from '@/components/common/ErrorState';
import { ListSkeleton } from '@/components/common/LoadingSkeletons';
import { PageHeader } from '@/components/common/PageHeader';
import { PageStack, Section } from '@/components/common/Section';
import { InfoNotice } from '@/components/common/InfoNotice';
import { Button } from '@/components/ui/button';
import {
  useArchiveResource,
  useResources,
  useRestoreResource,
  useDownloadResource,
} from '@/data/hooks';
import { ApiUnavailableError, errorMessageKey } from '@/data/errors';
import {
  RESOURCE_CATEGORIES,
  RESOURCE_LANGUAGES,
  type ResourceCategory,
  type ResourceListQuery,
  type ResourceView,
} from '@/domain';
import { fieldWithFallback } from '@/domain/rules/translations';
import { labelKeys } from '@/i18n/labels';
import { useLocalized } from '@/i18n/public';
import { env } from '@/lib/env';

import { ResourceCard } from '../components/ResourceCard';
import {
  ResourceFilters,
  type ResourceFilterValues,
  type ScopeFilter,
} from '../components/ResourceFilters';
import { ResourceFormDialog } from '../components/ResourceFormDialog';

function oneOf<T extends string>(values: readonly T[], value: string | null, fallback: T): T {
  return (values as readonly string[]).includes(value ?? '') ? (value as T) : fallback;
}

/** Library order: the categories as defined, with the restricted Rituals group last. */
const GROUP_ORDER: ResourceCategory[] = [
  ...RESOURCE_CATEGORIES.filter((category) => category !== 'rituals'),
  'rituals',
];

/** Starts the browser's own download of a signed URL (an anchor with `download`, no new window). */
function startBrowserDownload(url: string, fileName: string): void {
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = fileName;
  anchor.rel = 'noopener';
  anchor.style.display = 'none';
  document.body.append(anchor);
  anchor.click();
  anchor.remove();
}

/** The reader and pdf.js load only when a document is opened. */
const PdfReaderDialog = lazy(() => import('../reader/PdfReaderDialog'));

type Editor = { resource: ResourceView | null } | null;

/**
 * Documents and rituals. Everything the reader may see, grouped by category; search, category,
 * language, scope and "Show archived" live in the URL (?q=&category=&language=&scope=&archived=1).
 * Downloads are simulated in the demo and signed URLs on the live backend; managers add, edit, archive and restore through dialogs.
 */
export default function ResourcesPage() {
  const { t } = useTranslation();
  const { text, lang } = useLocalized();
  const policy = usePolicy();
  const [params, setParams] = useSearchParams();

  const canArchiveAny = policy.can('resource.archive');
  const filters: ResourceFilterValues = {
    search: params.get('q') ?? '',
    category: oneOf(['all', ...RESOURCE_CATEGORIES], params.get('category'), 'all'),
    language: oneOf(['all', ...RESOURCE_LANGUAGES], params.get('language'), 'all'),
    scope: oneOf<ScopeFilter>(['all', 'national', 'chapter'], params.get('scope'), 'all'),
    archived: canArchiveAny && params.get('archived') === '1',
  };

  const setFilter = useCallback(
    (key: keyof ResourceFilterValues, value: string | boolean) => {
      const name = key === 'search' ? 'q' : key;
      setParams(
        (previous) => {
          const next = new URLSearchParams(previous);
          if (value === false || value === '' || value === 'all') next.delete(name);
          else next.set(name, value === true ? '1' : value);
          return next;
        },
        { replace: true },
      );
    },
    [setParams],
  );

  const query: ResourceListQuery = {
    search: filters.search || undefined,
    category: filters.category,
    language: filters.language,
    scope: filters.scope,
    includeArchived: filters.archived || undefined,
  };
  const list = useResources(query);
  const resources = list.data ?? [];
  const filtered =
    filters.search !== '' ||
    filters.category !== 'all' ||
    filters.language !== 'all' ||
    filters.scope !== 'all' ||
    filters.archived;

  const download = useDownloadResource();
  const archive = useArchiveResource();
  const restore = useRestoreResource();
  const [editor, setEditor] = useState<Editor>(null);
  const [reading, setReading] = useState<{
    resource: ResourceView;
    opener: HTMLElement | null;
  } | null>(null);
  const [archiving, setArchiving] = useState<ResourceView | null>(null);
  const [restoring, setRestoring] = useState<ResourceView | null>(null);

  const titleOf = (resource: ResourceView) =>
    resource.translations[lang]?.title || fieldWithFallback(resource.translations, 'title')[lang];

  const onDownload = async (resource: ResourceView) => {
    try {
      const ticket = await download.mutateAsync(resource.id);
      if (ticket.url) startBrowserDownload(ticket.url, ticket.fileName);
      const name = ticket.watermarkedFor ? text(ticket.watermarkedFor) : null;
      if (ticket.simulated) {
        toast.success(
          name
            ? t('resources.toasts.downloadedWatermarked', { name })
            : t('resources.toasts.downloaded'),
        );
      } else {
        toast.success(
          name
            ? t('resources.toasts.downloadStartedWatermarked', { name })
            : t('resources.toasts.downloadStarted'),
        );
      }
    } catch (caught) {
      if (caught instanceof ApiUnavailableError) {
        toast.error(t('common.errors.featureNotConnected'));
      } else {
        const { key, params } = errorMessageKey(caught);
        toast.error(t(key, params));
      }
    }
  };

  const clearFilters = () => setParams(new URLSearchParams(), { replace: true });

  const groups = GROUP_ORDER.map((category) => ({
    category,
    items: resources.filter((resource) => resource.category === category),
  })).filter((group) => group.items.length > 0);

  return (
    <>
      <PageHeader
        title={t('nav.resources')}
        description={t('resources.description')}
        actions={
          policy.canUploadResource() ? (
            <Button onClick={() => setEditor({ resource: null })}>
              <PlusIcon aria-hidden="true" />
              {t('resources.add')}
            </Button>
          ) : null
        }
      />
      <PageStack>
        <ResourceFilters values={filters} onChange={setFilter} />

        <p role="status" aria-live="polite" className="sr-only">
          {list.isSuccess ? t('resources.resultCount', { count: resources.length }) : ''}
        </p>

        {list.isPending ? (
          <ListSkeleton rows={4} />
        ) : list.isError ? (
          <ErrorState
            error={list.error}
            onRetry={() => void list.refetch()}
            isRetrying={list.isRefetching}
          />
        ) : resources.length === 0 ? (
          filtered ? (
            <EmptyState
              variant="card"
              icon={SearchXIcon}
              title={t('common.states.noResultsTitle')}
              description={
                filters.search
                  ? t('common.states.noResultsFor', { query: filters.search })
                  : undefined
              }
              action={
                <Button variant="outline" onClick={clearFilters}>
                  {t('common.actions.clearFilters')}
                </Button>
              }
            />
          ) : (
            <EmptyState
              variant="card"
              icon={FileTextIcon}
              title={t('resources.empty.title')}
              description={t('resources.empty.description')}
            />
          )
        ) : (
          groups.map((group) => (
            <Section
              key={group.category}
              title={t(labelKeys.resourceCategory(group.category))}
              headingLevel={2}
            >
              {group.category === 'rituals' ? (
                <InfoNotice tone="info">
                  {t(env.functionsEnabled ? 'resources.ritualsNoteLive' : 'resources.ritualsNote')}
                </InfoNotice>
              ) : null}
              <ul className="flex flex-col gap-3">
                {group.items.map((resource) => (
                  <li key={resource.id}>
                    <ResourceCard
                      resource={resource}
                      downloading={download.isPending && download.variables === resource.id}
                      onDownload={(r) => void onDownload(r)}
                      onRead={(r) =>
                        setReading({
                          resource: r,
                          opener:
                            document.activeElement instanceof HTMLElement
                              ? document.activeElement
                              : null,
                        })
                      }
                      onEdit={(r) => setEditor({ resource: r })}
                      onArchive={setArchiving}
                      onRestore={setRestoring}
                    />
                  </li>
                ))}
              </ul>
            </Section>
          ))
        )}
      </PageStack>

      {reading ? (
        <Suspense fallback={null}>
          <PdfReaderDialog
            key={reading.resource.id}
            resourceId={reading.resource.id}
            title={titleOf(reading.resource)}
            canDownload={reading.resource.status !== 'archived'}
            onDownload={() => void onDownload(reading.resource)}
            returnFocusTo={reading.opener}
            onClose={() => setReading(null)}
          />
        </Suspense>
      ) : null}

      <ResourceFormDialog
        open={editor !== null}
        onOpenChange={(open) => {
          if (!open) setEditor(null);
        }}
        resource={editor?.resource ?? null}
        key={editor?.resource?.id ?? 'new'}
      />

      <ConfirmDialog
        open={archiving !== null}
        onOpenChange={(open) => {
          if (!open) setArchiving(null);
        }}
        title={t('resources.archive.title')}
        description={
          archiving ? t('resources.archive.description', { title: titleOf(archiving) }) : ''
        }
        confirmLabel={t('resources.archive.confirm')}
        variant="destructive"
        onConfirm={async () => {
          if (!archiving) return;
          await archive.mutateAsync(archiving.id);
          toast.success(t('resources.toasts.archived'));
        }}
      />
      <ConfirmDialog
        open={restoring !== null}
        onOpenChange={(open) => {
          if (!open) setRestoring(null);
        }}
        title={t('resources.restore.title')}
        description={
          restoring ? t('resources.restore.description', { title: titleOf(restoring) }) : ''
        }
        confirmLabel={t('resources.restore.confirm')}
        onConfirm={async () => {
          if (!restoring) return;
          await restore.mutateAsync(restoring.id);
          toast.success(t('resources.toasts.restored'));
        }}
      />
    </>
  );
}
