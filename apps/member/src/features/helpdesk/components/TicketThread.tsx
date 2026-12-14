import { useTranslation } from 'react-i18next';

import { useSubject } from '@/auth';
import { DateTime, KeyValueList, StatusBadge, useChapterName } from '@/components/common';
import { PlainTextBody } from '@/components/common/PlainTextBody';
import type { TicketMessage, TicketView } from '@/domain';
import { useLocalized } from '@/i18n/public';
import { cn } from '@/lib/utils';

/**
 * The conversation: an ordered list of messages, each labelled in text ("You", "Helpdesk" or the
 * requester's name for the helpdesk). No avatars and no photos. Staff reading someone else's
 * ticket also see the requester's display name and chapter; nothing else about the person.
 */
export function TicketThread({ ticket }: { ticket: TicketView }) {
  const { t } = useTranslation();
  const { text } = useLocalized();
  const subject = useSubject();
  const chapterName = useChapterName();
  const mine = ticket.requester.id === subject?.userId;

  const author = (message: TicketMessage): string => {
    if (message.authorId === subject?.userId) return t('helpdesk.drawer.you');
    return message.side === 'requester'
      ? text(ticket.requester.displayName)
      : t('helpdesk.drawer.helpdesk');
  };

  return (
    <div className="flex flex-col gap-5">
      <KeyValueList
        items={[
          {
            id: 'status',
            label: t('helpdesk.table.status'),
            value: <StatusBadge kind="ticket" status={ticket.status} />,
          },
          {
            id: 'category',
            label: t('helpdesk.drawer.category'),
            value: t(`helpdesk.categories.${ticket.category}`),
          },
          {
            id: 'requester',
            label: t('helpdesk.drawer.requester'),
            value: text(ticket.requester.displayName),
            hidden: mine,
          },
          {
            id: 'chapter',
            label: t('helpdesk.drawer.chapter'),
            value: chapterName(ticket.chapterId),
            hidden: mine,
          },
        ]}
      />
      <ol aria-label={t('helpdesk.drawer.thread')} className="flex flex-col gap-3">
        {ticket.messages.map((message) => {
          const own = message.authorId === subject?.userId;
          return (
            <li
              key={message.id}
              className={cn(
                'flex flex-col gap-1 rounded-lg border p-3',
                own ? 'bg-secondary/60' : 'bg-card',
              )}
            >
              <span className="flex flex-wrap items-baseline justify-between gap-x-3 text-xs text-muted-foreground">
                <span className="font-semibold text-foreground">{author(message)}</span>
                <DateTime value={message.createdAt} format="dateTime" />
              </span>
              <PlainTextBody text={message.body} className="gap-2 text-sm leading-relaxed" />
            </li>
          );
        })}
      </ol>
    </div>
  );
}
