/// <reference types="node" />
/**
 * M4a.9 integration test: notifications against the local full stack
 * (`npm run test:integration -- notification`). Signs in as the fixture personas and runs the real
 * adapter, so SQL decides who may send and who receives.
 */
import { afterAll, describe, expect, it } from 'vitest';

import { ConflictError, ForbiddenError, ValidationError } from '@/data/errors';
import type { Repositories } from '@/data/repositories';
import { idempotent } from '@/data/requestId';
import type { BroadcastInput, NotificationPreferences } from '@/domain';
import { e2eCredentials, personaTable, stackEnv } from '@/test/stack/env';

import { createSupabaseClient, createSwitchableStorage } from '../client';
import { createSupabaseRepositories } from '../index';
import type { SupabaseDeps } from '../rpc';
import { createUrlSigner } from '../storage';

const CH1 = 'c0a00000-0000-4000-8000-000000000001';

const open: SupabaseDeps[] = [];

async function signIn(key: string): Promise<Repositories> {
  const record = personaTable()[key];
  if (!record) throw new Error(`unknown persona ${key}`);
  const env = stackEnv();
  const storage = createSwitchableStorage();
  const client = createSupabaseClient(
    { supabaseUrl: env.SUPABASE_URL, supabaseAnonKey: env.SUPABASE_ANON_KEY },
    { storage, autoRefreshToken: false },
  );
  const deps: SupabaseDeps = {
    client,
    env: { contractCheck: true, functionsEnabled: false },
    storage,
    signer: createUrlSigner(client),
  };
  open.push(deps);
  const repositories = createSupabaseRepositories(deps);
  await repositories.auth.login({
    username: record.email,
    password: e2eCredentials().password,
    remember: true,
  });
  await deps.client.rpc('onboarding_skip');
  return repositories;
}

afterAll(() => {
  for (const deps of open) deps.signer.dispose();
});

let counter = 0;
const run = Date.now().toString(36);
function unique(label: string): string {
  counter += 1;
  return `${label} ${run}-${counter}`;
}

function broadcastInput(
  label: string,
  audience: BroadcastInput['audience'] = { scope: 'chapter', chapterId: CH1 },
): BroadcastInput {
  const name = unique(label);
  return {
    audience,
    category: 'chapter',
    title: { en: name, bg: `${name} (bg)` },
    body: { en: 'The hall is closed.', bg: 'Залата е затворена.' },
    link: null,
  };
}

describe('notifications against the stack', () => {
  it('a national broadcast reaches a ch-1 member, never the sender, and is audited', async () => {
    const sender = await signIn('u-national-officer');
    const member = await signIn('u-member');
    const input = broadcastInput('National notice', { scope: 'national' });
    const before = await member.notifications.unreadCount();
    const result = await idempotent(() => sender.notifications.broadcast(input));
    expect(result.recipientCount).toBeGreaterThan(0);
    expect(result.simulatedEmailCount).toBeGreaterThanOrEqual(0);

    expect(await member.notifications.unreadCount()).toBe(before + 1);
    const [latest] = await member.notifications.list({ filter: 'unread', limit: 5 });
    expect(latest?.title).toMatchObject({ kind: 'key' });
    const own = await sender.notifications.list({ limit: 200 });
    expect(JSON.stringify(own)).not.toContain(input.title.en);

    const admin = await signIn('u-admin');
    const audit = await admin.audit.list({ action: 'notification.broadcast', pageSize: 5 });
    expect(audit.items[0]).toMatchObject({
      action: 'notification.broadcast',
      actorId: personaTable()['u-national-officer']?.id,
    });
  });

  it('a chairman broadcasts to ch-1 and a member marks it read', async () => {
    const chairman = await signIn('u-advisor');
    const member = await signIn('u-member');
    const input = broadcastInput('Chapter notice');
    await idempotent(() => chairman.notifications.broadcast(input));
    const unread = await member.notifications.list({ filter: 'unread', limit: 20 });
    expect(unread.length).toBeGreaterThan(0);
    const before = await member.notifications.unreadCount();
    await member.notifications.markRead(unread[0]!.id);
    expect(await member.notifications.unreadCount()).toBe(before - 1);
    await member.notifications.markAllRead();
    expect(await member.notifications.unreadCount()).toBe(0);
  });

  it('refuses a broadcast from the secretary (PT403) and one with a category SQL does not allow', async () => {
    const officer = await signIn('u-officer');
    await expect(
      idempotent(() => officer.notifications.broadcast(broadcastInput('Refused'))),
    ).rejects.toBeInstanceOf(ForbiddenError);
    const chairman = await signIn('u-advisor');
    await expect(
      idempotent(() =>
        chairman.notifications.broadcast({ ...broadcastInput('Bad'), category: 'system' }),
      ),
    ).rejects.toBeInstanceOf(ValidationError);
  });

  it('preferences round trip, and the account in-app switch stays on', async () => {
    const member = await signIn('u-member');
    const original = await member.notifications.getPreferences();
    try {
      const wanted: NotificationPreferences = {
        digest: 'weekly',
        categories: {
          ...original.categories,
          events: { inApp: true, email: !original.categories.events.email },
          account: { inApp: false, email: false },
        },
      };
      const saved = await member.notifications.updatePreferences(wanted);
      expect(saved.digest).toBe('weekly');
      expect(saved.categories.events.email).toBe(wanted.categories.events.email);
      expect(saved.categories.account.inApp).toBe(true);
      expect(await member.notifications.getPreferences()).toEqual(saved);
    } finally {
      await member.notifications.updatePreferences(original);
    }
  });

  it('the sixth broadcast within an hour is refused as rateLimited', async () => {
    const sender = await signIn('u-s01');
    for (let n = 0; n < 5; n += 1) {
      await idempotent(() => sender.notifications.broadcast(broadcastInput(`Burst ${n}`)));
    }
    const error = await idempotent(() =>
      sender.notifications.broadcast(broadcastInput('Burst over')),
    ).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ConflictError);
  });
});
