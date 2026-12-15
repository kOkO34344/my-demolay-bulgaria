/**
 * Translation queue and editor. Rendered inside AdminLayout (which owns the page <h1> and the
 * section tabs), so this page starts at <h2>. The default export is lazy-loaded by the route table.
 */
import { useCallback, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useSearchParams } from 'react-router';

import { PageStack, Section } from '@/components/common';
import { useTranslationTasks } from '@/data/hooks';

import { TranslationEditor } from '../translations/TranslationEditor';
import { TranslationFilters } from '../translations/TranslationFilters';
import { TranslationQueue } from '../translations/TranslationQueue';
import {
  DEFAULT_TRANSLATION_URL_STATE,
  hasActiveTranslationFilters,
  parseTaskQuery,
  serializeTaskQuery,
  toTranslationQuery,
  type TranslationUrlState,
} from '../translations/translationView';

export default function AdminTranslationsPage() {
  const { t } = useTranslation();
  const [params, setParams] = useSearchParams();
  const state = useMemo(() => parseTaskQuery(params), [params]);
  const tasks = useTranslationTasks(toTranslationQuery(state));
  const [editedByMe, setEditedByMe] = useState<ReadonlySet<string>>(() => new Set());
  const onEdited = useCallback(
    (key: string) => setEditedByMe((previous) => new Set(previous).add(key)),
    [],
  );

  const update = (patch: Partial<TranslationUrlState>, options?: { replace?: boolean }) =>
    setParams(serializeTaskQuery({ ...state, ...patch }), options);
  const changeFilters = (patch: Partial<TranslationUrlState>) => update({ ...patch, page: 1 });
  const clearFilters = () =>
    update({ ...DEFAULT_TRANSLATION_URL_STATE, task: state.task }, { replace: true });
  const total = tasks.data?.total;

  return (
    <>
      <Section title={t('nav.admin.translations')} description={t('adminTranslations.description')}>
        <PageStack className="gap-4">
          <TranslationFilters state={state} onChange={changeFilters} onClear={clearFilters} />
          <p role="status" className="text-sm text-muted-foreground">
            {total === undefined ? '' : t('adminTranslations.count', { count: total })}
          </p>
          <TranslationQueue
            page={tasks.data}
            pageNumber={state.page}
            isLoading={tasks.isPending}
            error={tasks.error}
            onRetry={() => void tasks.refetch()}
            filtersActive={hasActiveTranslationFilters(state)}
            onPageChange={(page) => update({ page })}
            onOpen={(task) =>
              update({ task: { entityType: task.entityType, entityId: task.entityId } })
            }
          />
        </PageStack>
      </Section>
      <TranslationEditor
        task={state.task}
        onClose={() => update({ task: null }, { replace: true })}
        editedByMe={editedByMe}
        onEdited={onEdited}
      />
    </>
  );
}
