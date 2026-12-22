/// <reference types="node" />
/**
 * M4a.7 integration test: events against the local full stack (`npm run test:integration -- event`).
 * Signs in as the fixture personas. Every event the test needs is created here with a unique title,
 * so repeated runs and the browser specs never collide.
 */
import { afterAll, describe, expect, it } from 'vitest';

import { ConflictError, ForbiddenError, NotFoundError } from '@/data/errors';
import type { Repositories } from '@/data/repositories';
import { idempotent } from '@/data/requestId';
import type { EventCreateInput } from '@/domain';
import { buildCalendar } from '@/domain/rules/calendar';
import { clock } from '@/lib/clock';
import { e2eCredentials, personaTable, stackEnv } from '@/test/stack/env';

import { createSupabaseClient, createSwitchableStorage } from '../client';
import { createSupabaseRepositories } from '../index';
import type { SupabaseDeps } from '../rpc';
import { createUrlSigner } from '../storage';

const CH1 = 'c0a00000-0000-4000-8000-000000000001';
const PNG =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==';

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
  return repositories;
}

afterAll(() => {
  for (const deps of open) deps.signer.dispose();
});

const runId = `${Date.now().toString(36)}${Math.floor(Math.random() * 1296).toString(36)}`;
let counter = 0;
const unique = (prefix: string) => `${prefix} ${runId}-${(counter += 1)}`;

function inDays(days: number, hourUtc = 15): string {
  const date = new Date();
  date.setUTCDate(date.getUTCDate() + days);
  date.setUTCHours(hourUtc, 0, 0, 0);
  return date.toISOString();
}

function newEvent(overrides: Partial<EventCreateInput> = {}): EventCreateInput {
  const title = unique('Integration event');
  return {
    translations: {
      en: { title, summary: 'A summary.', description: 'A description.' },
      bg: { title: `${title} (bg)`, summary: 'Резюме.', description: 'Описание.' },
    },
    scope: 'chapter',
    chapterId: CH1,
    category: 'meeting',
    startsAt: inDays(10),
    endsAt: inDays(10, 17),
    location: {
      name: { en: 'Hall', bg: 'Зала' },
      address: { en: '', bg: '' },
      online: false,
      url: null,
    },
    capacity: 20,
    registrationDeadline: null,
    participantVisibility: 'organizers',
    publish: true,
    ...overrides,
  };
}

describe('events lifecycle', () => {
  it('u-s01 creates a draft and is refused a publish; u-officer is refused a create; u-advisor publishes', async () => {
    const creator = await signIn('u-s01');
    const draft = await idempotent(() => creator.events.create(newEvent({ publish: false })));
    expect(draft.status).toBe('draft');
    expect(draft.id).toMatch(/^[0-9a-f-]{36}$/);

    await expect(
      idempotent(() => creator.events.create(newEvent({ publish: true }))),
    ).rejects.toBeInstanceOf(ForbiddenError);
    const officer = await signIn('u-officer');
    await expect(
      idempotent(() => officer.events.create(newEvent({ publish: false }))),
    ).rejects.toBeInstanceOf(ForbiddenError);
    // A plain member does not even see the draft.
    const member = await signIn('u-member');
    await expect(member.events.get(draft.id)).rejects.toBeInstanceOf(NotFoundError);

    const advisor = await signIn('u-advisor');
    const published = await idempotent(() => advisor.events.publish(draft.id));
    expect(published.status).toBe('published');
    await expect(idempotent(() => advisor.events.publish(draft.id))).rejects.toBeInstanceOf(
      ConflictError,
    );
    expect((await member.events.get(draft.id)).status).toBe('published');
  });

  it('the advisor edits, changes capacity and visibility, adds an image and cancels with a reason', async () => {
    const advisor = await signIn('u-advisor');
    const event = await idempotent(() => advisor.events.create(newEvent()));
    const edited = await idempotent(() =>
      advisor.events.update(event.id, {
        translations: event.translations,
        scope: event.scope,
        chapterId: event.chapterId,
        category: 'social',
        startsAt: event.startsAt,
        endsAt: event.endsAt,
        location: event.location,
        capacity: 30,
        registrationDeadline: null,
        participantVisibility: 'members',
        obligatoryDay: 'educational',
      }),
    );
    expect(edited).toMatchObject({
      category: 'social',
      capacity: 30,
      obligatoryDay: 'educational',
    });
    expect((await idempotent(() => advisor.events.setCapacity(event.id, 5))).capacity).toBe(5);
    expect(
      (await idempotent(() => advisor.events.setParticipantVisibility(event.id, 'organizers')))
        .participantVisibility,
    ).toBe('organizers');

    const withImage = await idempotent(() => advisor.events.setImage(event.id, { src: PNG }));
    expect(withImage.imageUrl).toMatch(/\/storage\/v1\/object\/sign\/event-images\//);
    const response = await fetch(withImage.imageUrl as string);
    expect(response.status).toBe(200);
    const second = await idempotent(() => advisor.events.setImage(event.id, { src: PNG }));
    expect(second.imageUrl).not.toBe(withImage.imageUrl);
    const cleared = await idempotent(() => advisor.events.setImage(event.id, null));
    expect(cleared.imageUrl).toBeNull();

    const note = await idempotent(() => advisor.events.addNote(event.id, 'Bring the banner.'));
    expect(note.body).toBe('Bring the banner.');
    expect((await advisor.events.get(event.id)).notes.map((n) => n.id)).toContain(note.id);
    const member = await signIn('u-member');
    expect((await member.events.get(event.id)).notes).toEqual([]);

    const cancelled = await idempotent(() => advisor.events.cancel(event.id, 'Hall unavailable'));
    expect(cancelled).toMatchObject({ status: 'cancelled', cancelledReason: 'Hall unavailable' });
    // A cancelled event takes no new image: Storage's own policy (or the RPC) refuses it.
    const refused = await idempotent(() => advisor.events.setImage(event.id, { src: PNG })).catch(
      (e: unknown) => e,
    );
    expect(refused instanceof ForbiddenError || refused instanceof ConflictError).toBe(true);
  });

  it('lists upcoming events by default, hides drafts from members and lists past events newest first', async () => {
    const advisor = await signIn('u-advisor');
    const event = await idempotent(() => advisor.events.create(newEvent({ publish: false })));
    const member = await signIn('u-member');
    expect((await member.events.list()).map((e) => e.id)).not.toContain(event.id);
    expect((await advisor.events.list({ includeUnpublished: true })).map((e) => e.id)).toContain(
      event.id,
    );
    expect((await advisor.events.list()).map((e) => e.id)).not.toContain(event.id);

    const past = await member.events.list({ when: 'past' });
    const starts = past.map((e) => e.startsAt);
    expect(starts).toEqual([...starts].sort().reverse());
    const upcoming = await member.events.list({ when: 'upcoming' });
    const up = upcoming.map((e) => e.startsAt);
    expect(up).toEqual([...up].sort());
  });

  it('exports the same calendar file the shared builder makes for the authorized view', async () => {
    const advisor = await signIn('u-advisor');
    const event = await idempotent(() => advisor.events.create(newEvent()));
    const ics = await advisor.events.exportCalendar(event.id);
    const view = await advisor.events.get(event.id);
    expect(ics.content).toBe(
      buildCalendar(view, { language: 'en', now: clock.nowIso() }).content.replace(
        /DTSTAMP:\d{8}T\d{6}Z/,
        /DTSTAMP:\d{8}T\d{6}Z/.exec(ics.content)?.[0] ?? '',
      ),
    );
    const draft = await idempotent(() => advisor.events.create(newEvent({ publish: false })));
    await expect(advisor.events.exportCalendar(draft.id)).rejects.toBeInstanceOf(ConflictError);
  });
});

describe('events RSVP', () => {
  it('a member replies, the reply is read back and totals follow; a parent cannot reply', async () => {
    const advisor = await signIn('u-advisor');
    const event = await idempotent(() => advisor.events.create(newEvent({ capacity: 5 })));
    const member = await signIn('u-member');
    expect(await member.events.myRsvp(event.id)).toBeNull();
    const going = await member.events.rsvp(event.id, 'going');
    expect(going).toMatchObject({ id: event.id, myRsvp: 'going' });
    expect(going.totals.going).toBe(1);
    const row = await member.events.myRsvp(event.id);
    expect(row).toMatchObject({ eventId: event.id, status: 'going' });
    expect((await member.events.rsvp(event.id, 'maybe')).totals).toMatchObject({
      going: 0,
      maybe: 1,
    });
    expect((await member.events.participantTotals(event.id)).maybe).toBe(1);

    const parent = await signIn('u-parent');
    await expect(parent.events.rsvp(event.id, 'going')).rejects.toBeInstanceOf(ForbiddenError);
    expect((await parent.events.participantTotals(event.id)).maybe).toBe(1);
    await expect(parent.events.listParticipants(event.id)).rejects.toBeInstanceOf(ForbiddenError);
  });

  it('refuses a reply after the deadline and for a cancelled event with the message keys', async () => {
    const advisor = await signIn('u-advisor');
    const closed = await idempotent(() =>
      advisor.events.create(
        newEvent({ registrationDeadline: new Date(Date.now() + 3_000).toISOString() }),
      ),
    );
    const cancelled = await idempotent(() => advisor.events.create(newEvent()));
    await idempotent(() => advisor.events.cancel(cancelled.id, 'No hall'));
    const member = await signIn('u-member');
    const cancelledError = await member.events.rsvp(cancelled.id, 'going').catch((e: unknown) => e);
    expect(cancelledError).toMatchObject({ messageKey: 'messages.errors.eventCancelled' });
    await new Promise((resolve) => setTimeout(resolve, 3_500));
    const closedError = await member.events.rsvp(closed.id, 'going').catch((e: unknown) => e);
    expect(closedError).toBeInstanceOf(ConflictError);
    expect(closedError).toMatchObject({ messageKey: 'messages.errors.registrationClosed' });
  });

  it('six members racing for two seats: exactly two go, the others see the full message', async () => {
    const advisor = await signIn('u-advisor');
    const event = await idempotent(() => advisor.events.create(newEvent({ capacity: 2 })));
    const keys = ['u-s02', 'u-s03', 'u-s05', 'u-s06', 'u-s07', 'u-s08'];
    const members = await Promise.all(keys.map((key) => signIn(key)));
    const results = await Promise.allSettled(members.map((m) => m.events.rsvp(event.id, 'going')));
    const accepted = results.filter((r) => r.status === 'fulfilled');
    const refused = results.filter((r): r is PromiseRejectedResult => r.status === 'rejected');
    expect(accepted).toHaveLength(2);
    expect(refused).toHaveLength(4);
    for (const r of refused) {
      expect(r.reason).toBeInstanceOf(ConflictError);
      expect(r.reason).toMatchObject({ messageKey: 'messages.errors.eventFull' });
    }
    const totals = await advisor.events.participantTotals(event.id);
    expect(totals).toMatchObject({ going: 2, isFull: true, spotsLeft: 0 });
  });

  it('keeps the meeting link from a member who has not replied', async () => {
    const advisor = await signIn('u-advisor');
    const event = await idempotent(() =>
      advisor.events.create(
        newEvent({
          location: {
            name: { en: 'Online', bg: 'Онлайн' },
            address: { en: '', bg: '' },
            online: true,
            url: 'https://meet.example.org/room',
          },
        }),
      ),
    );
    expect(event.location.url).toBe('https://meet.example.org/room');
    const member = await signIn('u-member');
    expect((await member.events.get(event.id)).location.url).toBeNull();
    await member.events.rsvp(event.id, 'going');
    expect((await member.events.get(event.id)).location.url).toBe('https://meet.example.org/room');
  });
});

describe('events attendance and obligatory days', () => {
  it('the secretary reads the sheet of a past event, records attendance and sees it again', async () => {
    const officer = await signIn('u-officer');
    const past = (await officer.events.list({ when: 'past' })).filter(
      (e) => e.status === 'published' && e.chapterId === CH1,
    );
    const target = past[0];
    expect(target).toBeDefined();
    const sheet = await officer.events.listAttendance(target?.id ?? '');
    expect(sheet.length).toBeGreaterThan(0);
    const first = sheet[0];
    const recorded = await idempotent(() =>
      officer.events.recordAttendance(target?.id ?? '', [
        { userId: first?.person.id ?? '', status: 'present' },
      ]),
    );
    expect(recorded.find((e) => e.person.id === first?.person.id)?.record?.status).toBe('present');
    const member = await signIn('u-member');
    await expect(member.events.listAttendance(target?.id ?? '')).rejects.toBeInstanceOf(
      ForbiddenError,
    );
  });

  it('refuses attendance for an event that has not started', async () => {
    const advisor = await signIn('u-advisor');
    const event = await idempotent(() => advisor.events.create(newEvent()));
    const officer = await signIn('u-officer');
    const sheet = await officer.events.listAttendance(event.id);
    const error = await idempotent(() =>
      officer.events.recordAttendance(event.id, [
        { userId: sheet[0]?.person.id ?? '', status: 'present' },
      ]),
    ).catch((e: unknown) => e);
    expect(error).toMatchObject({ messageKey: 'messages.errors.attendanceNotStarted' });
  });

  it('the secretary may not add a note (no event.update); participants are listed for the organizers only', async () => {
    const advisor = await signIn('u-advisor');
    const event = await idempotent(() => advisor.events.create(newEvent()));
    const member = await signIn('u-member');
    await member.events.rsvp(event.id, 'going');
    const people = await advisor.events.listParticipants(event.id);
    expect(people.map((p) => p.status)).toContain('going');
    await expect(member.events.listParticipants(event.id)).rejects.toBeInstanceOf(ForbiddenError);
    const officer = await signIn('u-officer');
    await expect(
      idempotent(() => officer.events.addNote(event.id, 'Chairs needed.')),
    ).rejects.toBeInstanceOf(ForbiddenError);
  });

  it('lists the obligatory-day events of a year', async () => {
    const advisor = await signIn('u-advisor');
    const event = await idempotent(() =>
      advisor.events.create(newEvent({ obligatoryDay: 'patriots' })),
    );
    const year = new Date(event.startsAt).getUTCFullYear();
    const admin = await signIn('u-admin');
    const items = await admin.events.obligatoryDayEvents(year);
    const found = items.find((i) => i.eventId === event.id);
    expect(found).toMatchObject({ day: 'patriots', scope: 'chapter', chapterId: CH1 });
    await expect(admin.events.obligatoryDayEvents(1999)).rejects.toBeDefined();
  });
});
