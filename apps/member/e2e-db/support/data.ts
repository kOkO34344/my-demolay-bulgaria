import type { SupabaseClient } from '@supabase/supabase-js';
import { adminClient, personaClient } from '../../src/test/stack/client';
import { e2eCredentials } from '../../src/test/stack/env';
import { createPhonePool, digits, type TestPhone } from '../../src/test/stack/phonePool';

const runId = `${Date.now().toString(36)}${Math.floor(Math.random() * 1296).toString(36)}`;
let counter = 0;

/** A name no other test, project (desktop, mobile), retry or run can have used: `<prefix> <run id>-<n>`. */
export function uniqueName(prefix: string): string {
  counter += 1;
  return `${prefix} ${runId}-${counter}`;
}

/** An ISO timestamp `days` from now (noon in Sofia is not needed; events only need to be in the future). */
export function futureIso(days: number, hourUtc = 15): string {
  const date = new Date();
  date.setUTCDate(date.getUTCDate() + days);
  date.setUTCHours(hourUtc, 0, 0, 0);
  return date.toISOString();
}

async function phonesInUse(): Promise<ReadonlySet<string>> {
  const used = new Set<string>();
  const admin = adminClient();
  for (let page = 1; page < 20; page += 1) {
    const { data, error } = await admin.auth.admin.listUsers({ page, perPage: 1000 });
    if (error) throw error;
    for (const user of data.users) {
      if (user.phone) used.add(digits(user.phone));
      const pending = (user as { new_phone?: string }).new_phone;
      if (pending) used.add(digits(pending));
    }
    if (data.users.length < 1000) break;
  }
  return used;
}

let pool: ReturnType<typeof createPhonePool> | undefined;

/**
 * The next unused number of the ten-number test-OTP pool, with its code. A worker starts at its own offset (run id and
 * Playwright worker index) so parallel workers rarely meet; numbers a query of auth.users shows in use are skipped.
 * A test that changes a persona's phone restores the original in a `finally`.
 */
export async function nextTestPhone(): Promise<TestPhone> {
  if (!pool) {
    const worker = Number(process.env.TEST_PARALLEL_INDEX ?? 0);
    const seed = Number.parseInt(runId.slice(-2), 36) || 0;
    pool = createPhonePool(e2eCredentials().testOtp, seed + worker * 5, phonesInUse);
  }
  return pool.next();
}

export interface UpcomingEventOptions {
  publish?: boolean;
  chapterId?: string;
  title?: string;
  capacity?: number | null;
  startsInDays?: number;
  overrides?: Record<string, unknown>;
}

const CHAPTER_1 = 'c0a00000-0000-4000-8000-000000000001';
const FORBIDDEN_CREATORS = new Set(['u-officer']);

/**
 * Creates an event as the persona through `create_event` (default `u-advisor`: holds event.create and event.approve,
 * so `p_publish: true` works). For a draft pass `{ publish: false }` and `u-s01` or `x-adult-member`.
 * `u-officer` (ch_sec) holds neither permission and is refused here with a clear message.
 * Returns the RPC result (the event view with its id).
 */
export async function createUpcomingEvent(
  key = 'u-advisor',
  options: UpcomingEventOptions = {},
): Promise<Record<string, unknown>> {
  if (FORBIDDEN_CREATORS.has(key)) {
    throw new Error(
      `createUpcomingEvent: ${key} (ch_sec) holds neither event.create nor event.approve; use u-advisor, or u-s01 / x-adult-member for a draft`,
    );
  }
  const { publish = true, chapterId = CHAPTER_1, capacity = 20, startsInDays = 7 } = options;
  const title = options.title ?? uniqueName('Test event');
  const startsAt = futureIso(startsInDays);
  const endsAt = futureIso(startsInDays, 17);
  const input = {
    translations: {
      en: { title, summary: 'A summary.', description: 'A description.' },
      bg: { title: `${title} (bg)`, summary: 'Резюме.', description: 'Описание.' },
    },
    scope: 'chapter',
    chapterId,
    category: 'meeting',
    startsAt,
    endsAt,
    location: {
      name: { en: 'Hall', bg: 'Зала' },
      address: { en: '', bg: '' },
      online: false,
      url: null,
    },
    capacity,
    registrationDeadline: null,
    participantVisibility: 'organizers',
    ...options.overrides,
  };
  const client: SupabaseClient = await personaClient(key);
  const result = await client.rpc('create_event', {
    p_input: input,
    p_publish: publish,
    p_request_id: crypto.randomUUID(),
  });
  if (result.error) throw new Error(`createUpcomingEvent as ${key}: ${result.error.message}`);
  return result.data as Record<string, unknown>;
}
