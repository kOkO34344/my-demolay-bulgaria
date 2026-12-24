import { ClipboardListIcon } from 'lucide-react';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router';

import { useAuth, usePolicy } from '@/auth';
import { Button } from '@/components/ui/button';
import { useEventPrompts } from '@/data/hooks';
import { useFormatters, useLocale } from '@/i18n/public';
import { sessionStore } from '@/lib/storage';
import { paths } from '@/lib/routes';

import { promptTitle } from '../placeholderView';

const SHOWN = 3;
/** "Later" hides the card for this browser session and this person (the tab may be shared). */
export const PROMPTS_LATER_KEY = 'mdb.eventPromptsLater';

/**
 * The home card for officers who may complete placeholder events: how many wait, the next three (date and title) and
 * Fill in or Later. It is a query, not a stored prompt: it vanishes for everyone as soon as the last placeholder of the
 * chapter is filled, and it never renders for anyone else.
 */
export function EventDetailsPromptCard() {
  const { t } = useTranslation();
  const { lang: locale } = useLocale();
  const { user } = useAuth();
  const policy = usePolicy();
  const { date } = useFormatters();
  const allowed = policy.canAccessRoute('eventsFill');
  const query = useEventPrompts({ enabled: allowed });
  const [later, setLater] = useState(
    () => sessionStore.get(PROMPTS_LATER_KEY) === (user?.id ?? ''),
  );

  const list = query.data;
  if (!allowed || later || !list || list.total === 0) return null;

  const national = list.items.every((item) => item.chapterId === null);
  const first = list.items[0];
  return (
    <section
      aria-labelledby="home-event-prompts"
      className="flex flex-col gap-3 rounded-lg border border-l-4 border-l-brand-beacon bg-card p-4 sm:p-5"
    >
      <div className="flex items-start gap-3">
        <ClipboardListIcon
          aria-hidden="true"
          className="mt-1 size-5 shrink-0 text-muted-foreground"
        />
        <div className="flex min-w-0 flex-col gap-1">
          <h2 id="home-event-prompts" className="text-lg">
            {national
              ? t('eventsOpen.card.titleNational', { count: list.total })
              : t('eventsOpen.card.title', { count: list.total })}
          </h2>
          <p className="text-sm text-muted-foreground">{t('eventsOpen.card.description')}</p>
        </div>
      </div>
      <ul aria-label={t('eventsOpen.card.next')} className="flex flex-col gap-1 text-sm">
        {list.items.slice(0, SHOWN).map((item) => (
          <li key={item.eventId} className="flex flex-wrap gap-x-2">
            <span className="font-medium">{date(item.startsAt)}</span>
            <span lang={locale}>{promptTitle(item, locale) ?? t('eventsOpen.card.untitled')}</span>
          </li>
        ))}
      </ul>
      {list.total > SHOWN ? (
        <p className="text-sm text-muted-foreground">
          {t('eventsOpen.card.moreCount', { count: list.total - SHOWN })}
        </p>
      ) : null}
      <div className="flex flex-wrap gap-2">
        <Button asChild>
          <Link to={first ? `${paths.eventsFill()}?e=${first.eventId}` : paths.eventsFill()}>
            {t('eventsOpen.card.fill')}
          </Link>
        </Button>
        <Button
          type="button"
          variant="ghost"
          onClick={() => {
            sessionStore.set(PROMPTS_LATER_KEY, user?.id ?? '');
            setLater(true);
          }}
        >
          {t('eventsOpen.card.later')}
        </Button>
      </div>
    </section>
  );
}
