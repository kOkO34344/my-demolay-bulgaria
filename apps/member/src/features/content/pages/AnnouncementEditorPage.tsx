import { useTranslation } from 'react-i18next';
import { useParams } from 'react-router';

import { StatusBadge } from '@/components/common/Badges';
import { ErrorState } from '@/components/common/ErrorState';
import { DetailSkeleton } from '@/components/common/LoadingSkeletons';
import { PageHeader } from '@/components/common/PageHeader';
import { PageStack } from '@/components/common/Section';
import { WorkflowStepper } from '@/components/common/WorkflowStepper';
import { useChapters, usePost } from '@/data/hooks';
import type { AnnouncementStatus } from '@/domain';
import { useLocalized } from '@/i18n/public';
import { paths } from '@/lib/routes';

import { PostEditor } from '../components/PostEditor';

const STEPS = ['draft', 'submitted', 'published'] as const;

/** Archived posts sit after "Published" on the stepper; the badge says "Archived". */
function stepOf(status: AnnouncementStatus): (typeof STEPS)[number] {
  return status === 'archived' ? 'published' : status;
}

/**
 * One page for both routes: /content/new (create) and /content/:postId/edit (edit, review, publish).
 * The editor remounts when the status changes, so its validation follows the new status.
 */
export default function AnnouncementEditorPage() {
  const { t } = useTranslation();
  const { postId } = useParams();
  const { pick } = useLocalized();
  const query = usePost(postId);
  // The audience choices need the chapter list; load it before the form takes its defaults.
  const chapters = useChapters();

  const backLink = { to: paths.content(), label: t('content.editor.back') };
  const pageTitle = postId ? t('shell.routes.contentEdit') : t('shell.routes.contentCreate');

  if ((postId && query.isPending) || chapters.isPending) {
    return (
      <>
        <PageHeader title={pageTitle} backLink={backLink} />
        <DetailSkeleton />
      </>
    );
  }
  // A reload that fails keeps the editor (and what is typed in it) as long as the post was read once.
  if ((postId && !query.data) || (chapters.isError && !chapters.data)) {
    return (
      <>
        <PageHeader title={pageTitle} backLink={backLink} />
        <ErrorState
          error={query.error ?? chapters.error}
          onRetry={() => void (query.isError ? query.refetch() : chapters.refetch())}
          isRetrying={query.isRefetching || chapters.isRefetching}
        />
      </>
    );
  }

  const post = postId ? (query.data ?? null) : null;
  const status: AnnouncementStatus = post?.status ?? 'draft';
  const title = post ? pick(post.translations).value?.title : null;

  return (
    <>
      <PageHeader
        title={pageTitle}
        documentTitle={title ? `${pageTitle}: ${title}` : pageTitle}
        backLink={backLink}
        meta={
          <div className="flex flex-col gap-3">
            {post ? (
              <StatusBadge kind="content" status={post.status} className="self-start" />
            ) : null}
            <WorkflowStepper
              label={t('content.editor.workflowLabel')}
              current={stepOf(status)}
              steps={STEPS.map((step) => ({ id: step, label: t(`content.editor.steps.${step}`) }))}
            />
          </div>
        }
      />
      <PageStack>
        <PostEditor key={`${post?.id ?? 'new'}:${status}`} post={post} />
      </PageStack>
    </>
  );
}
