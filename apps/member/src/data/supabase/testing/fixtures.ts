import type { Session as AuthSession } from '@supabase/supabase-js';
import type { ZodType } from 'zod';

import {
  chapterDetailSchema,
  chapterSchema,
  currentMemberSchema,
  subjectSchema,
} from '@db/contracts/foundation';
import { notificationSchema } from '@db/contracts/comms-audit';

/**
 * Fixtures for adapter unit tests. `contractFixture` parses a value through the strict zod contract
 * of the SQL function it stands for, so a fixture cannot drift from SQL: a missing, extra or
 * mistyped key throws here, in the test, instead of passing a wrong shape to the adapter.
 */
export function contractFixture<T>(schema: ZodType<T>, value: unknown): T {
  const result = schema.safeParse(value);
  if (!result.success) {
    throw new Error(
      `fixture does not match its contract: ${JSON.stringify(result.error.issues, null, 2)}`,
    );
  }
  return result.data;
}

/** A deterministic UUID for tests: `uuid(1)` is `00000000-0000-4000-8000-000000000001`. */
export function uuid(n: number): string {
  return `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
}

export const USER_ID = uuid(1);
export const CHAPTER_ID = uuid(100);
export const NOW_ISO = '2026-12-21T10:00:00.000Z';

const text = (en: string, bg: string = en) => ({ en, bg });

const channel = { inApp: true, email: false };
export const notificationPreferencesFixture = {
  categories: {
    announcements: channel,
    events: channel,
    resources: channel,
    chapter: channel,
    approvals: channel,
    account: channel,
    system: channel,
    chat: channel,
  },
  digest: 'off' as const,
};

/** A `get_me` result. */
export function meFixture(overrides: Record<string, unknown> = {}) {
  return contractFixture(currentMemberSchema, {
    userId: USER_ID,
    firstName: text('Martin', 'Мартин'),
    lastName: text('Georgiev', 'Георгиев'),
    displayName: text('Martin Georgiev', 'Мартин Георгиев'),
    avatarUrl: null,
    memberType: 'active',
    demId: null,
    linkedMemberIds: [],
    chapterId: CHAPTER_ID,
    importedPosition: null,
    joinedAt: '2025-01-15',
    bio: null,
    notificationPreferences: notificationPreferencesFixture,
    privacy: { showInDirectory: true, allowMessages: false },
    account: {
      id: USER_ID,
      username: 'martin.georgiev',
      status: 'active',
      lastLoginAt: null,
      createdAt: NOW_ISO,
      mfaEnabled: false,
    },
    private: {
      email: 'martin@example.org',
      phone: '+359000000001',
      birthDate: '2009-03-02',
      address: null,
      consents: [],
    },
    language: 'bg',
    ...overrides,
  });
}

/** A `my_subject` result. */
export function subjectFixture(overrides: Record<string, unknown> = {}) {
  return contractFixture(subjectSchema, {
    userId: USER_ID,
    memberType: 'active',
    accountStatus: 'active',
    homeChapterId: CHAPTER_ID,
    linkedMemberIds: [],
    roles: [],
    specialAssignments: [],
    ...overrides,
  });
}

/** A `chapter_list` item. */
export function chapterFixture(overrides: Record<string, unknown> = {}) {
  return contractFixture(chapterSchema, {
    id: CHAPTER_ID,
    slug: 'chapter-one',
    name: text('Chapter One', 'Първи'),
    city: text('Sofia', 'София'),
    description: text('A chapter', 'Една обител'),
    foundedAt: '2020-05-01',
    meeting: {
      schedule: text('Fridays', 'Петъци'),
      venue: text('Hall', 'Зала'),
      address: text('1 Main St', 'ул. Главна 1'),
      notes: null,
    },
    status: 'active',
    isFictional: true,
    imageUrl: null,
    createdAt: NOW_ISO,
    updatedAt: NOW_ISO,
    ...overrides,
  });
}

/** A `chapter_get` result. */
export function chapterDetailFixture(overrides: Record<string, unknown> = {}) {
  return contractFixture(chapterDetailSchema, {
    ...chapterFixture(),
    leaders: [],
    memberCount: 12,
    ...overrides,
  });
}

/** A `notification_list` item. */
export function notificationFixture(overrides: Record<string, unknown> = {}) {
  return contractFixture(notificationSchema, {
    id: uuid(200),
    userId: USER_ID,
    category: 'announcements',
    title: { kind: 'key', key: 'notifications.fixture.title', params: {} },
    body: { kind: 'key', key: 'notifications.fixture.body', params: { name: null, flag: true } },
    link: null,
    actorId: null,
    createdAt: NOW_ISO,
    readAt: null,
    ...overrides,
  });
}

const b64url = (value: object) =>
  btoa(JSON.stringify(value)).replace(/=+$/, '').replace(/\+/g, '-').replace(/\//g, '_');

/** A fake access token: three dot-separated parts with a JSON payload. Never signed, never valid. */
export function fakeAccessToken(claims: Record<string, unknown> = {}): string {
  return `${b64url({ alg: 'none', typ: 'JWT' })}.${b64url({
    sub: USER_ID,
    role: 'authenticated',
    iat: 1_798_000_000,
    ...claims,
  })}.fake-signature`;
}

/** A GoTrue session as supabase-js returns it. */
export function authSessionFixture(
  userId: string = USER_ID,
  overrides: Partial<AuthSession> = {},
): AuthSession {
  return {
    access_token: fakeAccessToken({ sub: userId }),
    refresh_token: 'fake-refresh-token',
    expires_in: 900,
    expires_at: 1_798_000_900,
    token_type: 'bearer',
    user: {
      id: userId,
      aud: 'authenticated',
      app_metadata: {},
      user_metadata: {},
      created_at: NOW_ISO,
    },
    ...overrides,
  };
}
