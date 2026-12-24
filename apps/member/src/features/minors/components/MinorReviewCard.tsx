import { LinkIcon, UsersIcon } from 'lucide-react';
import { useId } from 'react';
import { useTranslation } from 'react-i18next';

import { useChapterName } from '@/components/common/useChapterName';
import { Button } from '@/components/ui/button';
import type { MinorReviewItem } from '@/domain/types/people';
import { useLocalized } from '@/i18n/public';

import type { ScopeProblem } from '../minorReview';
import { MinorStatusBadge } from './MinorStatusBadge';

export interface MinorReviewCardProps {
  item: MinorReviewItem;
  /** Why the reviewer may not act on this pair, or null. */
  problem: ScopeProblem | null;
  onReview: (opener: HTMLElement) => void;
  onLinkParent: (opener: HTMLElement) => void;
}

/**
 * One pending minor with the parent: the child's name, chapter and age as a number, whether a
 * parent email was entered (its domain only), the parent once their account exists, and the status
 * with what it means. The card never shows a full email, phone or birth date.
 */
export function MinorReviewCard({ item, problem, onReview, onLinkParent }: MinorReviewCardProps) {
  const { t } = useTranslation();
  const { text } = useLocalized();
  const chapterName = useChapterName();
  const reasonId = useId();
  const name = text(item.childName);
  const blocked = problem !== null;
  return (
    <article
      className="flex flex-col gap-3 rounded-lg border bg-card p-4 shadow-xs sm:p-5"
      data-testid="minor-card"
    >
      <div className="flex flex-wrap items-start justify-between gap-2">
        <h3 className="min-w-0 font-sans text-base font-bold break-words">{name}</h3>
        <MinorStatusBadge status={item.status} />
      </div>
      <p className="text-sm text-muted-foreground">{t(`minors.status.${item.status}`)}</p>
      <dl className="grid gap-x-4 gap-y-2 text-sm sm:grid-cols-2">
        <div className="min-w-0">
          <dt className="font-medium">{t('minors.card.child')}</dt>
          <dd className="text-muted-foreground">
            {chapterName(item.childChapterId)},{' '}
            {item.childAge === null
              ? t('minors.card.ageUnknown')
              : t('minors.card.age', { count: item.childAge })}
          </dd>
          <dd className="text-muted-foreground">
            {item.parentEmailDomain
              ? t('minors.card.parentEmailGiven', { domain: item.parentEmailDomain })
              : t('minors.card.parentEmailMissing')}
          </dd>
        </div>
        <div className="min-w-0">
          <dt className="font-medium">{t('minors.card.parent')}</dt>
          <dd className="text-muted-foreground">
            {item.parentName && item.parentChapterId
              ? t('minors.card.parentAccount', {
                  name: text(item.parentName),
                  chapter: chapterName(item.parentChapterId),
                })
              : t('minors.card.parentNone')}
          </dd>
          {item.status === 'waiting_consent' || item.parentConsentGiven ? (
            <dd className="text-muted-foreground">
              {item.parentConsentGiven
                ? t('minors.card.consentGiven')
                : t('minors.card.consentNeeded')}
            </dd>
          ) : null}
        </div>
      </dl>
      {blocked ? (
        <p id={reasonId} className="text-sm text-muted-foreground">
          {t(`minors.card.scope.${problem}`)}
        </p>
      ) : null}
      <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap">
        <Button
          variant="outline"
          disabled={blocked}
          aria-describedby={blocked ? reasonId : undefined}
          aria-label={t('minors.card.reviewBothNamed', { name })}
          onClick={(event) => onReview(event.currentTarget)}
        >
          <UsersIcon aria-hidden="true" />
          {t('minors.card.reviewBoth')}
        </Button>
        {item.status === 'waiting_parent' ? (
          <Button
            variant="ghost"
            disabled={blocked}
            aria-describedby={blocked ? reasonId : undefined}
            aria-label={t('minors.card.linkParentNamed', { name })}
            onClick={(event) => onLinkParent(event.currentTarget)}
          >
            <LinkIcon aria-hidden="true" />
            {t('minors.card.linkParent')}
          </Button>
        ) : null}
      </div>
    </article>
  );
}
