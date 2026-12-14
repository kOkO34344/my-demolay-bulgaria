/**
 * Chapters administration, rendered inside AdminLayout (which owns the page <h1> and the section
 * tabs), so this page starts at <h2>. The route needs system.manage and chapter.update.
 * Search, status filter and the open form live in the URL (?q=&status=&edit=<chapterId>|new);
 * opening the form adds a history entry so Back closes it.
 */
import { PlusIcon } from 'lucide-react';
import { useCallback, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useLocation, useNavigate, useSearchParams } from 'react-router';

import { useCan, usePolicy } from '@/auth';
import { SearchInput } from '@/components/common/SearchInput';
import { Section } from '@/components/common/Section';
import { SegmentedFilter } from '@/components/common/SegmentedFilter';
import { Button } from '@/components/ui/button';
import { useChapterSummaries, useChapters } from '@/data/hooks';
import type { Chapter, ChapterStatus } from '@/domain';

import { ChapterFormDialog } from '../chapters/ChapterFormDialog';
import { ChapterStatusDialog } from '../chapters/ChapterStatusDialog';
import { ChaptersTable, type ChapterRow } from '../chapters/ChaptersTable';

type StatusFilter = 'all' | ChapterStatus;
const STATUS_FILTERS: readonly StatusFilter[] = ['all', 'active', 'inactive'];

function statusFilterOf(value: string | null): StatusFilter {
  return STATUS_FILTERS.find((s) => s === value) ?? 'all';
}

/** Marks a history entry that opened the form, so closing the form can step back. */
const OPENED_FORM = { adminChaptersForm: true };

export default function AdminChaptersPage() {
  const { t } = useTranslation();
  const policy = usePolicy();
  const canCreate = useCan('chapter.update', { chapterId: null, level: 'national' });
  const navigate = useNavigate();
  const location = useLocation();
  const [params, setParams] = useSearchParams();

  const chapters = useChapters();
  const summaries = useChapterSummaries();
  const [statusTarget, setStatusTarget] = useState<Chapter | null>(null);

  const search = params.get('q') ?? '';
  const status = statusFilterOf(params.get('status'));
  const edit = params.get('edit');

  const setFilter = useCallback(
    (key: 'q' | 'status', value: string) => {
      setParams(
        (previous) => {
          const next = new URLSearchParams(previous);
          if (value === '' || value === 'all') next.delete(key);
          else next.set(key, value);
          return next;
        },
        { replace: true },
      );
    },
    [setParams],
  );

  const rows = useMemo<ChapterRow[] | undefined>(() => {
    if (!chapters.data) return undefined;
    const byId = new Map((summaries.data ?? []).map((s) => [s.chapterId, s]));
    const needle = search.trim().toLocaleLowerCase();
    return chapters.data
      .filter((chapter) => status === 'all' || chapter.status === status)
      .filter(
        (chapter) =>
          needle === '' ||
          [chapter.name.en, chapter.name.bg, chapter.city.en, chapter.city.bg, chapter.slug].some(
            (value) => value.toLocaleLowerCase().includes(needle),
          ),
      )
      .map((chapter) => ({ chapter, summary: byId.get(chapter.id) }));
  }, [chapters.data, summaries.data, search, status]);

  // The dialog opens only for a chapter that exists and that the reader may change.
  const editTarget =
    edit && edit !== 'new' ? (chapters.data?.find((c) => c.id === edit) ?? null) : null;
  const formOpen =
    edit === 'new' ? canCreate : editTarget !== null && policy.canUpdateChapter(editTarget.id);

  const openForm = useCallback(
    (value: string) => {
      setParams(
        (previous) => {
          const next = new URLSearchParams(previous);
          next.set('edit', value);
          return next;
        },
        { state: OPENED_FORM },
      );
    },
    [setParams],
  );

  const closeForm = useCallback(() => {
    const opened = (location.state as typeof OPENED_FORM | null)?.adminChaptersForm === true;
    if (opened) {
      void navigate(-1);
      return;
    }
    setParams(
      (previous) => {
        const next = new URLSearchParams(previous);
        next.delete('edit');
        return next;
      },
      { replace: true },
    );
  }, [location.state, navigate, setParams]);

  const filtersActive = search.trim() !== '' || status !== 'all';
  const clearFilters = () =>
    setParams(
      (previous) => {
        const next = new URLSearchParams(previous);
        next.delete('q');
        next.delete('status');
        return next;
      },
      { replace: true },
    );

  const onEdit = useCallback((chapter: Chapter) => openForm(chapter.id), [openForm]);

  return (
    <>
      <Section
        title={t('adminChapters.title')}
        description={t('adminChapters.description')}
        headingLevel={2}
        actions={
          canCreate ? (
            <Button onClick={() => openForm('new')}>
              <PlusIcon aria-hidden="true" />
              {t('adminChapters.new')}
            </Button>
          ) : null
        }
      >
        <div className="flex flex-wrap items-center gap-3">
          <SearchInput
            value={search}
            onChange={(value) => setFilter('q', value)}
            label={t('adminChapters.search.label')}
            placeholder={t('adminChapters.search.placeholder')}
            className="w-full sm:w-80"
          />
          <SegmentedFilter
            label={t('adminChapters.filter.label')}
            value={status}
            onValueChange={(value) => setFilter('status', value)}
            options={[
              { value: 'all', label: t('adminChapters.filter.all') },
              { value: 'active', label: t('adminChapters.filter.active') },
              { value: 'inactive', label: t('adminChapters.filter.inactive') },
            ]}
          />
        </div>

        <p role="status" aria-live="polite" className="sr-only">
          {rows ? t('adminChapters.resultCount', { count: rows.length }) : ''}
        </p>

        <ChaptersTable
          rows={rows}
          isLoading={chapters.isPending}
          error={chapters.error}
          onRetry={() => void chapters.refetch()}
          filtersActive={filtersActive}
          onClearFilters={clearFilters}
          onEdit={onEdit}
          onToggleStatus={setStatusTarget}
        />
      </Section>

      <ChapterFormDialog
        // A fresh form for each chapter, never a leftover from the previous one.
        key={edit ?? 'closed'}
        open={formOpen}
        onOpenChange={(open) => {
          if (!open) closeForm();
        }}
        chapterId={edit === 'new' ? null : (editTarget?.id ?? null)}
      />
      <ChapterStatusDialog
        chapter={statusTarget}
        onOpenChange={(open) => {
          if (!open) setStatusTarget(null);
        }}
      />
    </>
  );
}
