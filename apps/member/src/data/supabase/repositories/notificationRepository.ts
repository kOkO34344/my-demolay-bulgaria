import { notificationListSchema } from '@db/contracts/comms-audit';

import { NotFoundError, NotImplementedError } from '@/data/errors';
import type { NotificationRepository } from '@/data/repositories';
import type { Notification } from '@/domain';

import { isUuid } from '../dto';
import { callRpc, type SupabaseDeps } from '../rpc';

/**
 * Supabase implementation of `NotificationRepository`. M4a.3 wrote the four shell methods (the
 * bell and the inbox); preferences and broadcast are M4a.9's.
 */
export function createSupabaseNotificationRepository(deps: SupabaseDeps): NotificationRepository {
  return {
    async list(query = {}) {
      const rows = await callRpc(
        deps,
        'notification_list',
        {
          p_filter: query.filter ?? 'all',
          p_category: query.category ?? 'all',
          ...(query.limit !== undefined ? { p_limit: query.limit } : {}),
        },
        { contract: notificationListSchema },
      );
      // Params may be null or boolean in SQL; `resolveParam` (i18n/message.ts) is null-safe.
      return rows as unknown as Notification[];
    },

    async unreadCount() {
      const count = await callRpc<number>(deps, 'notification_unread_count');
      return count ?? 0;
    },

    async markRead(notificationId) {
      if (!isUuid(notificationId)) throw new NotFoundError('notification', notificationId);
      await callRpc(
        deps,
        'notification_mark_read',
        { p_id: notificationId },
        { entity: { type: 'notification', id: notificationId } },
      );
    },

    async markAllRead() {
      await callRpc(deps, 'notification_mark_all_read');
    },

    getPreferences: () => Promise.reject(new NotImplementedError('notifications.getPreferences')),
    updatePreferences: () =>
      Promise.reject(new NotImplementedError('notifications.updatePreferences')),
    broadcast: () => Promise.reject(new NotImplementedError('notifications.broadcast')),
  };
}
