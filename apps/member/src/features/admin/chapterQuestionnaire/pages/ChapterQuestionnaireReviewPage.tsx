/**
 * Chapter questionnaire review (`/admin/chapter-questionnaire`, guard `system.manage`): the beta
 * switch, every chapter with its number of answers, and (`?chapter=<id>`) one chapter's answers next
 * to its current data. Apply copies a chosen answer through the audited chapter update. Rendered
 * inside AdminLayout, which owns the page <h1>, so this page starts at <h2>.
 */
import { ArrowLeftIcon, CircleCheckIcon, ClockIcon } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { Link, useSearchParams } from 'react-router';
import { toast } from 'sonner';

import { useCan } from '@/auth';
import { ErrorState } from '@/components/common/ErrorState';
import { PermissionDenied } from '@/components/common/PermissionDenied';
import { PageStack, Section, SectionCard } from '@/components/common/Section';
import { Badge } from '@/components/ui/badge';
import { Button, buttonVariants } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { Switch } from '@/components/ui/switch';
import {
  useInvalidate,
  useMarkQuestionnaireReviewed,
  useQuestionnaireOverview,
  useQuestionnaireReview,
  useSetChapterQuestionnaireEnabled,
  useUpdateChapter,
} from '@/data/hooks';
import { errorMessageKey } from '@/data/errors';
import type { QuestionnaireAnswers } from '@/domain';
import { applyAnswerToChapter, type ApplicableField } from '@/domain/rules';
import { chapterToInput } from '@/features/admin/chapters/chapterForm';
import { useFormatters, useLocalized } from '@/i18n/public';
import { paths } from '@/lib/routes';

import { ReviewOther, ReviewTable } from '../components/ReviewTable';

function Overview() {
  const { t } = useTranslation();
  const { text } = useLocalized();
  const { dateTime } = useFormatters();
  const overview = useQuestionnaireOverview();
  const setEnabled = useSetChapterQuestionnaireEnabled();

  const flip = async (enabled: boolean) => {
    try {
      await setEnabled.mutateAsync(enabled);
      toast.success(
        t(
          enabled
            ? 'chapterQuestionnaire.admin.switchedOn'
            : 'chapterQuestionnaire.admin.switchedOff',
        ),
      );
    } catch (caught) {
      const { key, params } = errorMessageKey(caught);
      toast.error(t(key, params));
    }
  };

  if (overview.isPending) return <Skeleton className="h-56 w-full" />;
  if (overview.isError) {
    return (
      <ErrorState
        variant="section"
        error={overview.error}
        onRetry={() => void overview.refetch()}
        title={t('chapterQuestionnaire.admin.loadError')}
      />
    );
  }
  const { enabled, items } = overview.data;
  return (
    <PageStack>
      <SectionCard
        title={t('chapterQuestionnaire.admin.switchTitle')}
        description={t('chapterQuestionnaire.admin.switchHint')}
      >
        <div className="flex items-center gap-3">
          <Switch
            id="cq-switch"
            checked={enabled}
            disabled={setEnabled.isPending}
            onCheckedChange={(next) => void flip(next)}
          />
          <label htmlFor="cq-switch" className="font-medium">
            {t(enabled ? 'chapterQuestionnaire.admin.on' : 'chapterQuestionnaire.admin.off')}
          </label>
        </div>
      </SectionCard>
      <ul className="flex flex-col gap-2" aria-label={t('chapterQuestionnaire.admin.listLabel')}>
        {items.map((item) => (
          <li
            key={item.chapterId}
            className="flex flex-wrap items-center justify-between gap-3 rounded-lg border bg-card p-3"
          >
            <div className="flex min-w-0 flex-col gap-0.5">
              <span className="font-semibold">{text(item.name)}</span>
              <span className="text-sm text-muted-foreground">
                {t('chapterQuestionnaire.admin.answerCount', { count: item.answerCount })}
                {item.lastAnswerAt
                  ? ` · ${t('chapterQuestionnaire.admin.lastAnswer', { when: dateTime(item.lastAnswerAt) })}`
                  : ''}
              </span>
            </div>
            <div className="flex items-center gap-3">
              {item.answerCount === 0 ? null : item.needsReview ? (
                <Badge variant="warning">
                  <ClockIcon aria-hidden="true" />
                  {t('chapterQuestionnaire.admin.needsReview')}
                </Badge>
              ) : (
                <Badge variant="success">
                  <CircleCheckIcon aria-hidden="true" />
                  {t('chapterQuestionnaire.admin.reviewed')}
                </Badge>
              )}
              <Link
                to={paths.adminChapterQuestionnaire(item.chapterId)}
                aria-label={t('chapterQuestionnaire.admin.openLabel', { chapter: text(item.name) })}
                className={buttonVariants({ variant: 'outline', size: 'sm' })}
              >
                {t('chapterQuestionnaire.admin.open')}
              </Link>
            </div>
          </li>
        ))}
      </ul>
    </PageStack>
  );
}

function Review({ chapterId }: { chapterId: string }) {
  const { t } = useTranslation();
  const { text } = useLocalized();
  const { dateTime } = useFormatters();
  const review = useQuestionnaireReview(chapterId);
  const update = useUpdateChapter();
  const mark = useMarkQuestionnaireReviewed();
  const invalidate = useInvalidate();

  if (review.isPending) return <Skeleton className="h-72 w-full" />;
  if (review.isError) {
    return (
      <ErrorState
        variant="section"
        error={review.error}
        onRetry={() => void review.refetch()}
        title={t('chapterQuestionnaire.admin.loadError')}
      />
    );
  }
  const data = review.data;

  const apply = async (field: ApplicableField, answers: QuestionnaireAnswers, who: string) => {
    const input = applyAnswerToChapter(data.chapter, field, answers, chapterToInput);
    if (!input) return;
    try {
      await update.mutateAsync({ chapterId, input });
      await invalidate(['chapterQuestionnaire']);
      toast.success(
        t('chapterQuestionnaire.admin.applied', {
          field: t(`chapterQuestionnaire.admin.fields.${field}`),
          name: who,
        }),
      );
    } catch (caught) {
      const { key, params } = errorMessageKey(caught);
      toast.error(t(key, params));
    }
  };

  const toggleReviewed = async () => {
    try {
      await mark.mutateAsync({ chapterId, reviewed: data.reviewedAt === null });
    } catch (caught) {
      const { key, params } = errorMessageKey(caught);
      toast.error(t(key, params));
    }
  };

  return (
    <PageStack>
      <Link
        to={paths.adminChapterQuestionnaire()}
        className="inline-flex w-fit items-center gap-1 text-sm font-medium text-primary underline underline-offset-4"
      >
        <ArrowLeftIcon aria-hidden="true" className="size-4" />
        {t('chapterQuestionnaire.admin.back')}
      </Link>
      <Section
        title={text(data.chapter.name)}
        description={
          data.reviewedAt
            ? t('chapterQuestionnaire.admin.reviewedAt', { when: dateTime(data.reviewedAt) })
            : t('chapterQuestionnaire.admin.notReviewed')
        }
        actions={
          <Button
            type="button"
            variant="outline"
            disabled={mark.isPending}
            onClick={() => void toggleReviewed()}
          >
            {t(
              data.reviewedAt
                ? 'chapterQuestionnaire.admin.unmark'
                : 'chapterQuestionnaire.admin.mark',
            )}
          </Button>
        }
      >
        {data.answers.length === 0 ? (
          <p className="text-muted-foreground">{t('chapterQuestionnaire.admin.noAnswers')}</p>
        ) : (
          <PageStack>
            <h3 className="font-heading text-lg font-bold">
              {t('chapterQuestionnaire.admin.details')}
            </h3>
            <ReviewTable
              review={data}
              busy={update.isPending}
              onApply={(f, a, w) => void apply(f, a, w)}
            />
            <ReviewOther review={data} />
          </PageStack>
        )}
      </Section>
    </PageStack>
  );
}

export default function ChapterQuestionnaireReviewPage() {
  const { t } = useTranslation();
  const allowed = useCan('system.manage');
  const [params] = useSearchParams();
  const chapterId = params.get('chapter');
  if (!allowed) return <PermissionDenied />;
  return chapterId ? (
    <Review chapterId={chapterId} />
  ) : (
    <Section
      title={t('nav.admin.chapterQuestionnaire')}
      description={t('chapterQuestionnaire.admin.description')}
    >
      <Overview />
    </Section>
  );
}
