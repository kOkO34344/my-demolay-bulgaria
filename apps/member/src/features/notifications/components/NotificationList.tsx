import { useTranslation } from 'react-i18next';

import type { Notification } from '@/domain';

import { NotificationItem } from './NotificationItem';

export interface NotificationListProps {
  notifications: readonly Notification[];
}

/** Newest-first list of notifications. */
export function NotificationList({ notifications }: NotificationListProps) {
  const { t } = useTranslation();
  return (
    <ul
      aria-label={t('notifications.list.label')}
      className="divide-y overflow-hidden rounded-lg border bg-card"
    >
      {notifications.map((notification, index) => (
        <NotificationItem key={notification.id} notification={notification} index={index} />
      ))}
    </ul>
  );
}
