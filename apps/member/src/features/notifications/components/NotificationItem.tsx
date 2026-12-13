import { useTranslation } from 'react-i18next';
import { Link } from 'react-router';

import { usePolicy } from '@/auth';
import { DateTime } from '@/components/common/DateDisplay';
import { Button } from '@/components/ui/button';
import { useMarkNotificationRead } from '@/data/hooks';
import type { Notification } from '@/domain';
import { useMessageFormatter } from '@/i18n/public';
import { cn } from '@/lib/utils';

import { isSafeAppPath, routeIdForPath } from '../notificationsView';

export interface NotificationItemProps {
  notification: Notification;
  /** Position in the list, used to move focus after "Show more". */
  index: number;
}

/**
 * One notification row. The row is a link only when the target is a safe in-app path and the
 * signed-in user may open that route; otherwise it is plain text with an explicit "Mark as read".
 * Unread is shown by a dot, the visible-to-screen-readers "Unread" text and a heavier title.
 */
export function NotificationItem({ notification, index }: NotificationItemProps) {
  const { t } = useTranslation();
  const format = useMessageFormatter();
  const policy = usePolicy();
  const markRead = useMarkNotificationRead();
  const unread = notification.readAt === null;
  const title = format(notification.title);

  const target = notification.link?.to;
  const routeId = target && isSafeAppPath(target) ? routeIdForPath(target) : null;
  const linkTo = target && routeId && policy.canAccessRoute(routeId) ? target : null;

  const open = () => {
    if (unread) markRead.mutate(notification.id);
  };

  const content = (
    <>
      <span
        aria-hidden="true"
        className={cn(
          'mt-1.5 size-2.5 shrink-0 rounded-full',
          unread ? 'bg-primary' : 'border border-input bg-transparent',
        )}
      />
      <span className="flex min-w-0 flex-1 flex-col gap-0.5">
        {unread ? <span className="sr-only">{t('notifications.unread')}</span> : null}
        <span className={cn('text-sm break-words', unread ? 'font-semibold' : 'font-medium')}>
          {title}
        </span>
        <span className="text-sm break-words text-muted-foreground">
          {format(notification.body)}
        </span>
        <DateTime
          value={notification.createdAt}
          format="relative"
          className="text-xs text-muted-foreground"
        />
      </span>
    </>
  );

  return (
    <li
      tabIndex={-1}
      data-notification-index={index}
      className="flex items-start outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
    >
      {linkTo ? (
        <Link
          to={linkTo}
          onClick={open}
          className="flex min-h-11 min-w-0 flex-1 gap-3 px-4 py-3 focus-ring-inset hover:bg-accent"
        >
          {content}
        </Link>
      ) : (
        <>
          <div className="flex min-h-11 min-w-0 flex-1 gap-3 px-4 py-3">{content}</div>
          {unread ? (
            <Button
              variant="ghost"
              size="sm"
              className="mt-2 mr-2 shrink-0"
              aria-label={t('notifications.item.markAsReadFor', { title })}
              onClick={open}
            >
              {t('common.actions.markAsRead')}
            </Button>
          ) : null}
        </>
      )}
    </li>
  );
}
