import { MessageSquareHeartIcon } from 'lucide-react';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router';

import { useAuth } from '@/auth';
import { Button, buttonVariants } from '@/components/ui/button';
import { useMyChapterQuestionnaire } from '@/data/hooks';
import { paths } from '@/lib/routes';

/** "Later" hides the card for this browser session only (it returns after signing in again). */
const hiddenKey = (userId: string) => `dm.chapterQuestionnaire.later.${userId}`;

function wasHidden(userId: string): boolean {
  try {
    return window.sessionStorage.getItem(hiddenKey(userId)) === '1';
  } catch {
    return false;
  }
}

/**
 * Asks a person of a chapter to help complete its data (beta). Shown while the switch is on and the
 * person has not answered; the questions are optional, so "Later" is always allowed.
 */
export function ChapterQuestionnaireCard() {
  const { t } = useTranslation();
  const { member } = useAuth();
  const { data } = useMyChapterQuestionnaire();
  const userId = member?.userId ?? '';
  const [hidden, setHidden] = useState(() => wasHidden(userId));
  if (!data?.enabled || !data.chapterId || data.answered || hidden || !member) return null;
  const parent = member.memberType === 'parent';
  const later = () => {
    try {
      window.sessionStorage.setItem(hiddenKey(userId), '1');
    } catch {
      /* the card still hides for this page view */
    }
    setHidden(true);
  };
  return (
    <section
      aria-labelledby="chapter-questionnaire-card"
      className="mb-8 flex flex-col gap-3 rounded-lg border border-l-4 border-l-brand-gold bg-card p-4 sm:flex-row sm:items-center sm:justify-between sm:p-5"
    >
      <div className="flex items-start gap-3">
        <MessageSquareHeartIcon
          aria-hidden="true"
          className="mt-0.5 size-5 shrink-0 text-primary"
        />
        <div className="flex flex-col gap-1">
          <h2 id="chapter-questionnaire-card" className="font-sans text-base font-bold">
            {t(
              parent ? 'chapterQuestionnaire.card.titleParent' : 'chapterQuestionnaire.card.title',
            )}
          </h2>
          <p className="text-sm text-muted-foreground">
            {t(parent ? 'chapterQuestionnaire.card.bodyParent' : 'chapterQuestionnaire.card.body')}
          </p>
        </div>
      </div>
      <div className="flex flex-wrap gap-2">
        <Button type="button" variant="ghost" onClick={later}>
          {t('chapterQuestionnaire.card.later')}
        </Button>
        <Link to={paths.chapterQuestionnaire()} className={buttonVariants()}>
          {t('chapterQuestionnaire.card.action')}
        </Link>
      </div>
    </section>
  );
}
