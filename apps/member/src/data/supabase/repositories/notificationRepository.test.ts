import { afterEach, describe, expect, it, vi } from 'vitest';

import { broadcastResultSchema, notificationPreferencesSchema } from '@db/contracts/comms-audit';

import { ConflictError, ForbiddenError } from '@/data/errors';
import { idempotent, withRequestId } from '@/data/requestId';
import type { BroadcastInput, NotificationPreferences } from '@/domain';

import { createFakeSupabase, fail } from '../testing/fakeClient';
import {
  contractFixture,
  notificationFixture,
  notificationPreferencesFixture,
  uuid,
} from '../testing/fixtures';
import { createSupabaseNotificationRepository } from './notificationRepository';

afterEach(() => vi.restoreAllMocks());

const text = (en: string, bg: string = en) => ({ en, bg });
const input: BroadcastInput = {
  audience: { scope: 'chapter', chapterId: uuid(100) },
  category: 'chapter',
  title: text('Hall', 'Зала'),
  body: text('Closed', 'Затворена'),
  link: null,
};

describe('notification list', () => {
  it('asks for the most rows when there is no limit and clamps a limit to 1 to 200', async () => {
    const fake = createFakeSupabase({ rpc: { notification_list: [] } });
    const repo = createSupabaseNotificationRepository(fake.deps);
    await repo.list();
    await repo.list({ limit: 5000 });
    await repo.list({ limit: 0 });
    expect(fake.rpcCalls('notification_list').map((c) => c.args.p_limit)).toEqual([200, 200, 1]);
  });

  it('reads the codes that SQL stores as texts', async () => {
    const fake = createFakeSupabase({
      rpc: {
        notification_list: [
          notificationFixture({
            body: {
              kind: 'key',
              key: 'messages.notifications.roleChanged.body',
              params: { role: 'ch_sec', scope: 'chapter' },
            },
          }),
        ],
      },
    });
    const [item] = await createSupabaseNotificationRepository(fake.deps).list();
    expect(item?.body).toMatchObject({
      params: { role: { en: 'Chapter Secretary' }, scope: { en: 'Chapter', bg: 'Обител' } },
    });
  });

  it('hides notifications whose link entity type is message (row N3)', async () => {
    const fake = createFakeSupabase({
      rpc: {
        notification_list: [
          notificationFixture({ id: uuid(201) }),
          notificationFixture({
            id: uuid(202),
            link: { to: '/messages/1', entityType: 'message', entityId: 'm1' },
          }),
        ],
      },
    });
    const items = await createSupabaseNotificationRepository(fake.deps).list();
    expect(items.map((n) => n.id)).toEqual([uuid(201)]);
  });
});

describe('notification preferences', () => {
  const stored = contractFixture(notificationPreferencesSchema, notificationPreferencesFixture);

  it('get returns the stored preferences', async () => {
    const fake = createFakeSupabase({ rpc: { notification_preferences_get: stored } });
    const prefs = await createSupabaseNotificationRepository(fake.deps).getPreferences();
    expect(prefs).toEqual(stored);
    expect(fake.rpcCalls('notification_preferences_get')[0]?.args).toEqual({});
  });

  it('update always sends account.inApp = true (row N2) and returns the saved value', async () => {
    const fake = createFakeSupabase({ rpc: { notification_preferences_update: stored } });
    const repo = createSupabaseNotificationRepository(fake.deps);
    const wanted: NotificationPreferences = {
      ...stored,
      digest: 'weekly',
      categories: { ...stored.categories, account: { inApp: false, email: true } },
    };
    const saved = await repo.updatePreferences(wanted);
    const sent = fake.rpcCalls('notification_preferences_update')[0]?.args
      .p_prefs as NotificationPreferences;
    expect(sent.categories.account).toEqual({ inApp: true, email: true });
    expect(sent.digest).toBe('weekly');
    expect(saved).toEqual(stored);
  });
});

describe('broadcast', () => {
  const result = contractFixture(broadcastResultSchema, { recipientCount: 4, emailCount: 2 });

  it('sends the request id, the audience and the localized text, and maps emailCount', async () => {
    const fake = createFakeSupabase({ rpc: { notification_broadcast: result } });
    const repo = createSupabaseNotificationRepository(fake.deps);
    const mapped = await withRequestId(uuid(900), () => repo.broadcast(input));
    expect(mapped).toEqual({ recipientCount: 4, simulatedEmailCount: 2 });
    expect(fake.rpcCalls('notification_broadcast')[0]?.args).toEqual({
      p_audience: input.audience,
      p_category: 'chapter',
      p_title: input.title,
      p_body: input.body,
      p_link: null,
      p_request_id: uuid(900),
    });
  });

  it('retries once with the same id after a network failure', async () => {
    let calls = 0;
    const fake = createFakeSupabase({
      rpc: {
        notification_broadcast: () => {
          calls += 1;
          return calls === 1 ? fail(new TypeError('Failed to fetch')) : result;
        },
      },
    });
    await idempotent(() => createSupabaseNotificationRepository(fake.deps).broadcast(input));
    const ids = fake.rpcCalls('notification_broadcast').map((c) => c.args.p_request_id);
    expect(ids).toHaveLength(2);
    expect(ids[0]).toBe(ids[1]);
  });

  it('maps the hourly cap to ConflictError and a missing permission to ForbiddenError', async () => {
    const limited = createFakeSupabase({
      rpc: {
        notification_broadcast: () =>
          fail({ code: 'PT409', message: 'comms.errors.rateLimited', details: null, hint: null }),
      },
    });
    await expect(
      createSupabaseNotificationRepository(limited.deps).broadcast(input),
    ).rejects.toBeInstanceOf(ConflictError);
    const refused = createFakeSupabase({
      rpc: {
        notification_broadcast: () =>
          fail({
            code: 'PT403',
            message: 'dbCore.errors.forbidden',
            details: null,
            hint: 'permission_denied',
          }),
      },
    });
    await expect(
      createSupabaseNotificationRepository(refused.deps).broadcast(input),
    ).rejects.toBeInstanceOf(ForbiddenError);
  });
});
