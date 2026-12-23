import {
  broadcastResultSchema,
  notificationListSchema,
  notificationPreferencesSchema,
} from '@db/contracts/comms-audit';

import { NotFoundError } from '@/data/errors';
import type { NotificationRepository } from '@/data/repositories';
import type { Notification, NotificationPreferences } from '@/domain';

import { isUuid } from '../dto';
import { labelMessage } from '../messageLabels';
import { callRpc, type SupabaseDeps } from '../rpc';

/** `notification_list` clamps `p_limit` to 1 to 200; a query without a limit asks for the most. */
const MAX_LIMIT = 200;

/** Notifications about 1:1 messages stay hidden (mock rule, bug 9; row N3): SQL has no filter. */
const isVisible = (notification: Notification): boolean =>
  notification.link?.entityType !== 'message';

/** The in-app switch of the account category is locked in the UI; SQL does not enforce it (row N2). */
function withAccountLocked(preferences: NotificationPreferences): NotificationPreferences {
  return {
    ...preferences,
    categories: {
      ...preferences.categories,
      account: { ...preferences.categories.account, inApp: true },
    },
  };
}

/**
 * Supabase implementation of `NotificationRepository`. M4a.3 wrote the four shell methods (the
 * bell and the inbox); M4a.9 added preferences and broadcast.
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
          p_limit: Math.min(MAX_LIMIT, Math.max(1, Math.trunc(query.limit ?? MAX_LIMIT))),
        },
        { contract: notificationListSchema },
      );
      // Params may be null or boolean in SQL; `resolveParam` (i18n/message.ts) is null-safe.
      return (rows as unknown as Notification[]).filter(isVisible).map((notification) => ({
        ...notification,
        title: labelMessage(notification.title),
        body: labelMessage(notification.body),
      }));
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

    async getPreferences() {
      return callRpc(
        deps,
        'notification_preferences_get',
        {},
        { contract: notificationPreferencesSchema },
      );
    },

    async updatePreferences(preferences) {
      return callRpc(
        deps,
        'notification_preferences_update',
        { p_prefs: withAccountLocked(preferences) },
        { contract: notificationPreferencesSchema },
      );
    },

    async broadcast(input) {
      // The request id is read first, before any await (callRpc does it synchronously).
      const result = await callRpc(
        deps,
        'notification_broadcast',
        {
          p_audience: input.audience,
          p_category: input.category,
          p_title: input.title,
          p_body: input.body,
          p_link: input.link,
        },
        { audited: true, contract: broadcastResultSchema },
      );
      return {
        recipientCount: result.recipientCount,
        simulatedEmailCount: result.emailCount,
      };
    },
  };
}
