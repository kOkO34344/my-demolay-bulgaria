import { afterEach, describe, expect, it, vi } from 'vitest';

import {
  eventAttendanceRowSchema,
  eventNoteSchema,
  eventParticipantSchema,
  eventViewSchema,
  obligatoryDayEventSchema,
  rsvpResultSchema,
} from '@db/contracts/events';

import { ConflictError, NotFoundError, ValidationError } from '@/data/errors';
import { deriveRequestId, idempotent } from '@/data/requestId';
import type { EventCreateInput, EventInput } from '@/domain';
import { buildCalendar } from '@/domain/rules/calendar';
import { clock } from '@/lib/clock';

import { createFakeSupabase, fail, functionHttpError } from '../testing/fakeClient';
import { CHAPTER_ID, NOW_ISO, USER_ID, contractFixture, uuid } from '../testing/fixtures';
import { createSupabaseEventRepository } from './eventRepository';

afterEach(() => vi.restoreAllMocks());

const text = (en: string, bg: string = en) => ({ en, bg });
const EVENT_ID = uuid(500);
const OTHER = uuid(2);

const totals = {
  going: 1,
  maybe: 0,
  notGoing: 0,
  capacity: 2,
  spotsLeft: 1,
  isFull: false,
};

function eventFixture(overrides: Record<string, unknown> = {}) {
  return contractFixture(eventViewSchema, {
    id: EVENT_ID,
    status: 'published',
    scope: 'chapter',
    chapterId: CHAPTER_ID,
    category: 'meeting',
    translations: {
      en: { title: 'Meeting', summary: 'Sum', description: 'Desc' },
      bg: { title: 'Среща', summary: 'Рез', description: 'Опис' },
    },
    translationStatus: { en: 'reviewed', bg: 'reviewed' },
    startsAt: '2027-03-10T15:00:00.000Z',
    endsAt: '2027-03-10T17:00:00.000Z',
    registrationDeadline: null,
    location: { name: text('Hall'), address: text('1 St'), online: false, url: null },
    organizerId: USER_ID,
    capacity: 2,
    participantVisibility: 'members',
    obligatoryDay: null,
    notes: [],
    cancelledReason: null,
    cancelledAt: null,
    publishedAt: NOW_ISO,
    imageUrl: null,
    datePrecision: 'exact',
    photoCount: 0,
    photos: [],
    createdBy: USER_ID,
    createdAt: NOW_ISO,
    updatedAt: NOW_ISO,
    organizer: { id: USER_ID, displayName: text('Org', 'Орг'), avatarUrl: null },
    chapterName: text('Chapter One', 'Първи'),
    myRsvp: null,
    totals,
    needsDetails: false,
    revision: 1,
    addedByMember: false,
    ...overrides,
  });
}

const page = (items: unknown[], total = items.length) => ({ items, total });

const INPUT: EventInput = {
  translations: { en: { title: 'Meeting', summary: 'Sum', description: 'Desc' } },
  scope: 'chapter',
  chapterId: CHAPTER_ID,
  category: 'meeting',
  startsAt: '2027-03-10T15:00:00.000Z',
  endsAt: '2027-03-10T17:00:00.000Z',
  location: { name: text('Hall'), address: text('1 St'), online: false, url: null },
  capacity: 2,
  registrationDeadline: null,
  participantVisibility: 'members',
};

const DATA_URL = 'data:image/png;base64,iVBORw0KGgo=';

describe('events.list', () => {
  it('defaults to upcoming, hides drafts and sends only the keys that are set', async () => {
    const fake = createFakeSupabase({
      rpc: {
        list_events: page([
          eventFixture({ id: uuid(501) }),
          eventFixture({ id: uuid(502), status: 'draft', publishedAt: null }),
          eventFixture({
            id: uuid(503),
            status: 'cancelled',
            cancelledReason: 'x',
            cancelledAt: NOW_ISO,
          }),
        ]),
      },
    });
    const events = await createSupabaseEventRepository(fake.deps).list({
      scope: 'all',
      category: 'all',
      search: ' games ',
    });
    expect(fake.rpcCalls('list_events')[0]?.args).toEqual({
      p_query: { when: 'upcoming', search: 'games', limit: 100, offset: 0 },
    });
    expect(events.map((e) => e.id)).toEqual([uuid(501), uuid(503)]);
  });

  it('includeUnpublished keeps drafts, an explicit status and filters are forwarded', async () => {
    const fake = createFakeSupabase({
      rpc: {
        list_events: page([eventFixture({ status: 'draft', publishedAt: null })]),
      },
    });
    const repo = createSupabaseEventRepository(fake.deps);
    expect(await repo.list({ when: 'all', includeUnpublished: true })).toHaveLength(1);
    await repo.list({
      when: 'all',
      status: 'draft',
      chapterId: CHAPTER_ID,
      month: '2027-03',
      scope: 'national',
      category: 'service',
    });
    expect(fake.rpcCalls('list_events')[1]?.args.p_query).toEqual({
      when: 'all',
      scope: 'national',
      chapterId: CHAPTER_ID,
      category: 'service',
      month: '2027-03',
      status: 'draft',
      limit: 100,
      offset: 0,
    });
  });

  it('reverses SQL order for past events (newest first) and keeps it for upcoming', async () => {
    const a = eventFixture({ id: uuid(501), startsAt: '2027-01-01T10:00:00.000Z' });
    const b = eventFixture({ id: uuid(502), startsAt: '2027-02-01T10:00:00.000Z' });
    const fake = createFakeSupabase({ rpc: { list_events: page([a, b]) } });
    const repo = createSupabaseEventRepository(fake.deps);
    expect((await repo.list({ when: 'past' })).map((e) => e.id)).toEqual([uuid(502), uuid(501)]);
    expect((await repo.list({ when: 'upcoming' })).map((e) => e.id)).toEqual([
      uuid(501),
      uuid(502),
    ]);
  });

  it('fetches every page until total and signs images and organizer avatars', async () => {
    const first = Array.from({ length: 100 }, (_, i) => eventFixture({ id: uuid(1000 + i) }));
    const second = [
      eventFixture({
        id: uuid(2000),
        imageUrl: `events/${uuid(2000)}/a.png`,
        organizer: {
          id: USER_ID,
          displayName: text('Org', 'Орг'),
          avatarUrl: `${USER_ID}/avatar/a.png`,
        },
      }),
    ];
    const fake = createFakeSupabase({
      rpc: {
        list_events: (args: Record<string, unknown>) => {
          const offset = (args.p_query as { offset: number }).offset;
          return offset === 0 ? page(first, 101) : page(second, 101);
        },
      },
    });
    const events = await createSupabaseEventRepository(fake.deps).list({ when: 'all' });
    expect(events).toHaveLength(101);
    expect(
      fake.rpcCalls('list_events').map((c) => (c.args.p_query as { offset: number }).offset),
    ).toEqual([0, 100]);
    const last = events[100];
    expect(last?.imageUrl).toMatch(
      /^https:\/\/fake\.test\/storage\/v1\/object\/sign\/event-images\//,
    );
    expect(last?.organizer?.avatarUrl).toMatch(/\/avatars\//);
    expect(events[0]?.imageUrl).toBeNull();
  });

  it('signs the gallery photos, keeps their order and drops one that cannot be signed', async () => {
    const photo = (n: number) => ({
      id: uuid(3000 + n),
      path: `events/${EVENT_ID}/${n}.jpg`,
      position: n,
      caption: text(`Caption ${n}`, `Надпис ${n}`),
    });
    const dto = eventFixture({
      datePrecision: 'month',
      photoCount: 3,
      photos: [photo(1), photo(2), photo(3)],
    });
    const fake = createFakeSupabase({
      rpc: { get_event: dto },
      storage: {
        signedUrl: (_bucket: string, path: string) =>
          path.endsWith('/2.jpg')
            ? null
            : `https://fake.test/storage/v1/object/sign/event-images/${path}`,
      },
    });
    const event = await createSupabaseEventRepository(fake.deps).get(EVENT_ID);
    expect(event.datePrecision).toBe('month');
    expect(event.photoCount).toBe(3);
    expect(event.photos.map((p) => p.position)).toEqual([1, 3]);
    expect(event.photos[0]).toEqual({
      id: uuid(3001),
      url: `https://fake.test/storage/v1/object/sign/event-images/events/${EVENT_ID}/1.jpg`,
      position: 1,
      caption: text('Caption 1', 'Надпис 1'),
    });
    expect(JSON.stringify(event)).not.toContain('"path"');
  });

  it('shows no image when the path cannot be signed', async () => {
    const fake = createFakeSupabase({
      rpc: { list_events: page([eventFixture({ imageUrl: `events/${EVENT_ID}/a.png` })]) },
      storage: { signedUrl: () => null },
    });
    const [event] = await createSupabaseEventRepository(fake.deps).list({ when: 'all' });
    expect(event?.imageUrl).toBeNull();
  });
});

describe('events.get', () => {
  it('maps get_event and treats a malformed id and a PT404 as not found', async () => {
    const fake = createFakeSupabase({
      rpc: {
        get_event: (args: Record<string, unknown>) =>
          args.p_event_id === EVENT_ID
            ? eventFixture()
            : fail({ code: 'PT404', message: 'dbCore.errors.notFound', details: null, hint: null }),
      },
    });
    const repo = createSupabaseEventRepository(fake.deps);
    expect((await repo.get(EVENT_ID)).id).toBe(EVENT_ID);
    await expect(repo.get('ev-ch1')).rejects.toBeInstanceOf(NotFoundError);
    await expect(repo.get(uuid(999))).rejects.toBeInstanceOf(NotFoundError);
    expect(fake.rpcCalls('get_event')).toHaveLength(2);
  });
});

describe('events writes', () => {
  it('create generates p_event_id, passes p_publish and the request id last, without publish in the input', async () => {
    const fake = createFakeSupabase({ rpc: { create_event: eventFixture({ status: 'draft' }) } });
    const input: EventCreateInput = { ...INPUT, publish: false };
    await idempotent(() => createSupabaseEventRepository(fake.deps).create(input));
    await idempotent(() =>
      createSupabaseEventRepository(fake.deps).create({ ...input, publish: true }),
    );
    const [first, second] = fake.rpcCalls('create_event');
    expect(Object.keys(first?.args ?? {})).toEqual([
      'p_input',
      'p_publish',
      'p_event_id',
      'p_request_id',
    ]);
    expect(first?.args.p_publish).toBe(false);
    expect(second?.args.p_publish).toBe(true);
    expect(first?.args.p_input).toEqual(INPUT);
    expect(first?.args.p_event_id).toMatch(/^[0-9a-f-]{36}$/);
    expect(first?.args.p_event_id).not.toBe(second?.args.p_event_id);
  });

  it('create maps the readiness error to field errors', async () => {
    const fake = createFakeSupabase({
      rpc: {
        create_event: () =>
          fail({
            code: 'PT422',
            message: 'eventsDb.errors.notReady',
            details: JSON.stringify({ 'translations.en.title': 'validation.required' }),
            hint: null,
          }),
      },
    });
    const error = await idempotent(() =>
      createSupabaseEventRepository(fake.deps).create({ ...INPUT, publish: true }),
    ).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ValidationError);
    expect(error).toMatchObject({ messageKey: 'eventsDb.errors.notReady' });
  });

  it.each([
    ['update', 'update_event', ['p_event_id', 'p_input', 'p_request_id']],
    ['publish', 'publish_event', ['p_event_id', 'p_request_id']],
    ['cancel', 'cancel_event', ['p_event_id', 'p_reason', 'p_request_id']],
    ['setCapacity', 'set_event_capacity', ['p_event_id', 'p_capacity', 'p_request_id']],
    [
      'setParticipantVisibility',
      'set_participant_visibility',
      ['p_event_id', 'p_visibility', 'p_request_id'],
    ],
  ] as const)('%s calls %s with the request id last', async (method, rpcName, keys) => {
    const fake = createFakeSupabase({ rpc: { [rpcName]: eventFixture() } });
    const repo = createSupabaseEventRepository(fake.deps);
    const calls = {
      update: () => repo.update(EVENT_ID, INPUT),
      publish: () => repo.publish(EVENT_ID),
      cancel: () => repo.cancel(EVENT_ID, 'Bad weather'),
      setCapacity: () => repo.setCapacity(EVENT_ID, 5),
      setParticipantVisibility: () => repo.setParticipantVisibility(EVENT_ID, 'organizers'),
    };
    const view = await idempotent(calls[method]);
    expect(view.id).toBe(EVENT_ID);
    const args = fake.rpcCalls(rpcName)[0]?.args ?? {};
    expect(Object.keys(args)).toEqual(keys);
    expect(args.p_event_id).toBe(EVENT_ID);
    await expect(calls[method]().then(() => 'ok')).resolves.toBe('ok');
  });

  it('a wrong state and a move with notes arrive as conflicts with their keys', async () => {
    const fake = createFakeSupabase({
      rpc: {
        publish_event: () =>
          fail({
            code: 'PT409',
            message: 'eventsDb.errors.invalidTransition',
            details: null,
            hint: null,
          }),
        update_event: () =>
          fail({
            code: 'PT409',
            message: 'eventsDb.errors.moveBlocked',
            details: null,
            hint: null,
          }),
      },
    });
    const repo = createSupabaseEventRepository(fake.deps);
    const a = await repo.publish(EVENT_ID).catch((e: unknown) => e);
    const b = await repo.update(EVENT_ID, INPUT).catch((e: unknown) => e);
    expect(a).toBeInstanceOf(ConflictError);
    expect(a).toMatchObject({ messageKey: 'eventsDb.errors.invalidTransition' });
    expect(b).toMatchObject({ messageKey: 'eventsDb.errors.moveBlocked' });
    await expect(repo.cancel('nope', 'x')).rejects.toBeInstanceOf(NotFoundError);
  });
});

describe('events.setImage', () => {
  it('uploads, sets the path with a derived id, then removes the previous object', async () => {
    const previous = `events/${EVENT_ID}/old.png`;
    const fake = createFakeSupabase({
      rpc: {
        get_event: eventFixture({ imageUrl: previous }),
        set_event_image: (args: Record<string, unknown>) =>
          eventFixture({ imageUrl: args.p_path as string }),
      },
    });
    const repo = createSupabaseEventRepository(fake.deps);
    const view = await idempotent(() => {
      const promise = repo.setImage(EVENT_ID, { src: DATA_URL });
      return promise;
    });
    expect(view.imageUrl).toMatch(/^https:\/\/fake\.test\//);

    const storage = fake.calls.filter((c) => c.kind === 'storage');
    const upload = storage.find((c) => c.method === 'upload');
    const remove = storage.find((c) => c.method === 'remove');
    const path = (upload?.args[0] as string) ?? '';
    expect(path).toMatch(new RegExp(`^events/${EVENT_ID}/[0-9a-f-]{36}\\.png$`));
    const rpc = fake.rpcCalls('set_event_image')[0];
    expect(Object.keys(rpc?.args ?? {})).toEqual(['p_event_id', 'p_path', 'p_request_id']);
    expect(rpc?.args.p_path).toBe(path);
    expect(remove?.args[0]).toEqual([previous]);
    // order: read, upload, write, remove
    const order = fake.calls.flatMap((c) =>
      c.kind === 'rpc'
        ? [c.name]
        : c.kind === 'storage' && c.method !== 'createSignedUrls'
          ? [c.method]
          : [],
    );
    expect(order).toEqual(['get_event', 'upload', 'set_event_image', 'remove']);
    expect(String(rpc?.args.p_request_id)).toMatch(/^[0-9a-f-]{36}$/);
  });

  describe('the clean copy (avatar-resize with a bucket)', () => {
    const build = (answer: () => unknown) =>
      createFakeSupabase({
        env: { functionsEnabled: true },
        rpc: {
          get_event: eventFixture({ imageUrl: null }),
          set_event_image: (args: Record<string, unknown>) =>
            eventFixture({ imageUrl: args.p_path as string }),
        },
        functions: { 'avatar-resize': answer },
      });
    const copyPath = `events/${EVENT_ID}/copy.webp`;
    const uploaded = (fake: ReturnType<typeof build>) => {
      const upload = fake.calls.find((c) => c.kind === 'storage' && c.method === 'upload');
      return upload?.kind === 'storage' ? (upload.args[0] as string) : '';
    };

    it('saves the path of the copy the function made', async () => {
      const fake = build(() => ({ path: copyPath, width: 800, height: 600, bytes: 100 }));
      await createSupabaseEventRepository(fake.deps).setImage(EVENT_ID, { src: DATA_URL });
      const call = fake.calls.find((c) => c.kind === 'function');
      expect(call).toMatchObject({
        name: 'avatar-resize',
        body: { path: uploaded(fake), bucket: 'event-images' },
      });
      expect(fake.rpcCalls('set_event_image')[0]?.args.p_path).toBe(copyPath);
    });

    it('keeps the upload when the function is not deployed', async () => {
      const fake = build(() => functionHttpError(404, { message: 'Function not found' }));
      await createSupabaseEventRepository(fake.deps).setImage(EVENT_ID, { src: DATA_URL });
      expect(fake.rpcCalls('set_event_image')[0]?.args.p_path).toBe(uploaded(fake));
    });

    it('removes the upload and saves nothing when the function refuses the picture', async () => {
      const fake = build(() =>
        functionHttpError(422, {
          error: { status: 422, key: 'edgeErrors.errors.imageUnreadable' },
        }),
      );
      await expect(
        createSupabaseEventRepository(fake.deps).setImage(EVENT_ID, { src: DATA_URL }),
      ).rejects.toBeInstanceOf(ValidationError);
      expect(fake.rpcCalls('set_event_image')).toEqual([]);
      const removed = fake.calls.find((c) => c.kind === 'storage' && c.method === 'remove');
      expect(removed).toMatchObject({ args: [[uploaded(fake)]] });
    });
  });

  it('keeps the file of an imported cover: it is also the first gallery photo', async () => {
    const cover = `events/${EVENT_ID}/1.jpg`;
    const fake = createFakeSupabase({
      rpc: {
        get_event: eventFixture({
          imageUrl: cover,
          photoCount: 1,
          photos: [{ id: uuid(3001), path: cover, position: 1, caption: text('', '') }],
        }),
        set_event_image: eventFixture(),
      },
    });
    await idempotent(() => createSupabaseEventRepository(fake.deps).setImage(EVENT_ID, null));
    const methods = fake.calls.flatMap((c) =>
      c.kind === 'storage' && c.method !== 'createSignedUrls' ? [c.method] : [],
    );
    expect(methods).toEqual([]);
  });

  it('derives its id from the action id, so the same action replays and others differ', async () => {
    const fake = createFakeSupabase({
      rpc: { get_event: eventFixture(), set_event_image: eventFixture() },
    });
    const repo = createSupabaseEventRepository(fake.deps);
    const { withRequestId } = await import('@/data/requestId');
    await withRequestId(uuid(77), () => repo.setImage(EVENT_ID, { src: DATA_URL }));
    await withRequestId(uuid(77), () => repo.setImage(EVENT_ID, { src: DATA_URL }));
    await withRequestId(uuid(78), () => repo.setImage(EVENT_ID, { src: DATA_URL }));
    const ids = fake.rpcCalls('set_event_image').map((c) => c.args.p_request_id);
    expect(ids[0]).toBe(deriveRequestId(uuid(77), 'event-image'));
    expect(ids[0]).toBe(ids[1]);
    expect(ids[2]).not.toBe(ids[0]);
    expect(ids[0]).not.toBe(uuid(77));
  });

  it('null clears the image and removes the previous object without uploading', async () => {
    const previous = `events/${EVENT_ID}/old.webp`;
    const fake = createFakeSupabase({
      rpc: { get_event: eventFixture({ imageUrl: previous }), set_event_image: eventFixture() },
    });
    await idempotent(() => createSupabaseEventRepository(fake.deps).setImage(EVENT_ID, null));
    expect(fake.rpcCalls('set_event_image')[0]?.args.p_path).toBeNull();
    const storage = fake.calls.filter(
      (c) => c.kind === 'storage' && c.method !== 'createSignedUrls',
    );
    expect(storage.map((c) => (c.kind === 'storage' ? c.method : ''))).toEqual(['remove']);
  });

  it('removes the new object again when the write is refused and keeps the old one', async () => {
    const fake = createFakeSupabase({
      rpc: {
        get_event: eventFixture({ imageUrl: `events/${EVENT_ID}/old.png` }),
        set_event_image: () =>
          fail({
            code: 'PT403',
            message: 'dbCore.errors.forbidden',
            details: null,
            hint: 'permission_denied',
          }),
      },
    });
    await expect(
      idempotent(() =>
        createSupabaseEventRepository(fake.deps).setImage(EVENT_ID, { src: DATA_URL }),
      ),
    ).rejects.toMatchObject({ name: expect.stringMatching(/Forbidden/) as unknown });
    const removes = fake.calls.filter((c) => c.kind === 'storage' && c.method === 'remove');
    expect(removes).toHaveLength(1);
    const upload = fake.calls.find((c) => c.kind === 'storage' && c.method === 'upload');
    expect(removes[0]?.kind === 'storage' && removes[0].args[0]).toEqual([
      upload?.kind === 'storage' ? upload.args[0] : '',
    ]);
  });

  it('treats the signed URL on screen as "unchanged" and writes nothing', async () => {
    const fake = createFakeSupabase({
      rpc: { get_event: eventFixture({ imageUrl: `events/${EVENT_ID}/a.png` }) },
    });
    const view = await idempotent(() =>
      createSupabaseEventRepository(fake.deps).setImage(EVENT_ID, {
        src: 'https://fake.test/storage/v1/object/sign/event-images/x?token=t',
      }),
    );
    expect(view.imageUrl).toMatch(/^https:\/\/fake\.test\//);
    expect(fake.rpcCalls('set_event_image')).toHaveLength(0);
    expect(fake.calls.some((c) => c.kind === 'storage' && c.method === 'upload')).toBe(false);
  });

  it('refuses a file type the bucket does not take before anything is written', async () => {
    const fake = createFakeSupabase({ rpc: { get_event: eventFixture() } });
    await expect(
      createSupabaseEventRepository(fake.deps).setImage(EVENT_ID, {
        src: 'data:image/gif;base64,R0lGODlhAQABAAAAACw=',
      }),
    ).rejects.toBeInstanceOf(ValidationError);
    expect(fake.rpcCalls('set_event_image')).toHaveLength(0);
  });
});

describe('events.rsvp and reads of the own reply', () => {
  it('rsvp_set is followed by get_event and returns the view, not { status, totals }', async () => {
    const fake = createFakeSupabase({
      rpc: {
        rsvp_set: contractFixture(rsvpResultSchema, { status: 'going', totals }),
        get_event: eventFixture({ myRsvp: 'going' }),
      },
    });
    const view = await createSupabaseEventRepository(fake.deps).rsvp(EVENT_ID, 'going');
    expect(view.myRsvp).toBe('going');
    expect(view.id).toBe(EVENT_ID);
    expect(fake.rpcCalls().map((c) => c.name)).toEqual(['rsvp_set', 'get_event']);
    expect(fake.rpcCalls('rsvp_set')[0]?.args).toEqual({ p_event_id: EVENT_ID, p_status: 'going' });
  });

  it.each([
    ['messages.errors.eventFull'],
    ['messages.errors.registrationClosed'],
    ['messages.errors.eventCancelled'],
    ['messages.errors.eventPast'],
    ['messages.errors.eventNotPublished'],
  ])('a PT409 %s arrives as ConflictError with that key and no re-read', async (key) => {
    const fake = createFakeSupabase({
      rpc: { rsvp_set: () => fail({ code: 'PT409', message: key, details: null, hint: null }) },
    });
    const error = await createSupabaseEventRepository(fake.deps)
      .rsvp(EVENT_ID, 'going')
      .catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ConflictError);
    expect(error).toMatchObject({ messageKey: key });
    expect(fake.rpcCalls('get_event')).toHaveLength(0);
  });

  it('myRsvp reads the own row of rsvps or null', async () => {
    const fake = createFakeSupabase({
      tables: {
        rsvps: [
          {
            event_id: EVENT_ID,
            user_id: OTHER,
            status: 'maybe',
            responded_at: '2027-01-01T00:00:00+00:00',
          },
          {
            event_id: EVENT_ID,
            user_id: USER_ID,
            status: 'going',
            responded_at: '2027-01-02T10:00:00.5+00:00',
          },
        ],
      },
    });
    const repo = createSupabaseEventRepository(fake.deps);
    expect(await repo.myRsvp(EVENT_ID)).toEqual({
      id: `${EVENT_ID}:${USER_ID}`,
      eventId: EVENT_ID,
      userId: USER_ID,
      status: 'going',
      respondedAt: '2027-01-02T10:00:00.500Z',
    });
    expect(await repo.myRsvp(uuid(501))).toBeNull();
    const query = fake.calls.find((c) => c.kind === 'from');
    expect(query?.kind === 'from' && query.query.filters).toEqual([
      { op: 'eq', column: 'event_id', value: EVENT_ID },
      { op: 'eq', column: 'user_id', value: USER_ID },
    ]);
  });

  it('participantTotals is the totals of get_event', async () => {
    const fake = createFakeSupabase({ rpc: { get_event: eventFixture() } });
    expect(await createSupabaseEventRepository(fake.deps).participantTotals(EVENT_ID)).toEqual(
      totals,
    );
  });
});

describe('events participants, attendance, notes, obligatory days', () => {
  it('listParticipants unwraps the rows and signs avatars', async () => {
    const row = contractFixture(eventParticipantSchema, {
      person: { id: OTHER, displayName: text('A', 'А'), avatarUrl: `${OTHER}/avatar/a.png` },
      chapterId: CHAPTER_ID,
      status: 'going',
      respondedAt: NOW_ISO,
    });
    const fake = createFakeSupabase({ rpc: { event_participants: [row] } });
    const people = await createSupabaseEventRepository(fake.deps).listParticipants(EVENT_ID);
    expect(people).toHaveLength(1);
    expect(people[0]?.person.avatarUrl).toMatch(/^https:\/\/fake\.test\//);
    expect(fake.rpcCalls('event_participants')[0]?.args).toEqual({ p_event_id: EVENT_ID });
  });

  it('a refused participant list is a ForbiddenError', async () => {
    const fake = createFakeSupabase({
      rpc: {
        event_participants: () =>
          fail({
            code: 'PT403',
            message: 'dbCore.errors.forbidden',
            details: null,
            hint: 'permission_denied',
          }),
      },
    });
    await expect(
      createSupabaseEventRepository(fake.deps).listParticipants(EVENT_ID),
    ).rejects.toMatchObject({ messageKey: expect.any(String) as unknown });
  });

  const sheetRow = contractFixture(eventAttendanceRowSchema, {
    person: { id: OTHER, displayName: text('A', 'А'), avatarUrl: null },
    chapterId: CHAPTER_ID,
    rsvp: 'going',
    record: null,
  });

  it('listAttendance maps the sheet', async () => {
    const fake = createFakeSupabase({ rpc: { event_attendance_sheet: [sheetRow] } });
    const sheet = await createSupabaseEventRepository(fake.deps).listAttendance(EVENT_ID);
    expect(sheet).toEqual([sheetRow]);
  });

  it('recordAttendance writes, then returns the re-read sheet (not the EventView)', async () => {
    const recorded = {
      ...sheetRow,
      record: {
        id: `${EVENT_ID}:${OTHER}`,
        eventId: EVENT_ID,
        userId: OTHER,
        status: 'present',
        recordedBy: USER_ID,
        recordedAt: NOW_ISO,
      },
    };
    const fake = createFakeSupabase({
      rpc: { record_attendance: eventFixture(), event_attendance_sheet: [recorded] },
    });
    const records = [{ userId: OTHER, status: 'present' as const }];
    const sheet = await idempotent(() =>
      createSupabaseEventRepository(fake.deps).recordAttendance(EVENT_ID, records),
    );
    expect(sheet[0]?.record?.status).toBe('present');
    expect(fake.rpcCalls().map((c) => c.name)).toEqual([
      'record_attendance',
      'event_attendance_sheet',
    ]);
    const args = fake.rpcCalls('record_attendance')[0]?.args ?? {};
    expect(Object.keys(args)).toEqual(['p_event_id', 'p_records', 'p_request_id']);
    expect(args.p_records).toEqual(records);
  });

  it('a record for someone who is not eligible is a field error', async () => {
    const fake = createFakeSupabase({
      rpc: {
        record_attendance: () =>
          fail({
            code: 'PT422',
            message: 'messages.errors.attendanceNotEligible',
            details: JSON.stringify({ records: 'messages.errors.attendanceNotEligible' }),
            hint: null,
          }),
      },
    });
    const error = await idempotent(() =>
      createSupabaseEventRepository(fake.deps).recordAttendance(EVENT_ID, [
        { userId: OTHER, status: 'present' },
      ]),
    ).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ValidationError);
    expect(fake.rpcCalls('event_attendance_sheet')).toHaveLength(0);
  });

  it('addNote maps the note and carries the request id', async () => {
    const note = contractFixture(eventNoteSchema, {
      id: uuid(900),
      authorId: USER_ID,
      body: 'Bring chairs',
      createdAt: NOW_ISO,
    });
    const fake = createFakeSupabase({ rpc: { add_event_note: note } });
    const result = await idempotent(() =>
      createSupabaseEventRepository(fake.deps).addNote(EVENT_ID, 'Bring chairs'),
    );
    expect(result).toEqual(note);
    expect(Object.keys(fake.rpcCalls('add_event_note')[0]?.args ?? {})).toEqual([
      'p_event_id',
      'p_body',
      'p_request_id',
    ]);
  });

  it('obligatoryDayEvents unwraps items and refuses a year outside 2000 to 2100', async () => {
    const item = contractFixture(obligatoryDayEventSchema, {
      eventId: EVENT_ID,
      chapterId: CHAPTER_ID,
      scope: 'chapter',
      day: 'patriots',
      title: text('Patriots', 'Патриоти'),
      startsAt: '2027-03-10T15:00:00.000Z',
      endsAt: '2027-03-10T17:00:00.000Z',
    });
    const fake = createFakeSupabase({ rpc: { obligatory_day_events: { items: [item] } } });
    const repo = createSupabaseEventRepository(fake.deps);
    expect(await repo.obligatoryDayEvents(2027)).toEqual([item]);
    expect(fake.rpcCalls('obligatory_day_events')[0]?.args).toEqual({ p_year: 2027 });
    await expect(repo.obligatoryDayEvents(1999)).rejects.toBeInstanceOf(ValidationError);
    await expect(repo.obligatoryDayEvents(2.5)).rejects.toBeInstanceOf(ValidationError);
  });
});

describe('open events and placeholders (M2i)', () => {
  it('addEvent calls add_event with a generated id and the request id last; the creator may be hidden (null)', async () => {
    const fake = createFakeSupabase({
      rpc: {
        add_event: eventFixture({
          addedByMember: true,
          organizerId: null,
          createdBy: null,
          organizer: null,
        }),
      },
    });
    const view = await idempotent(() => createSupabaseEventRepository(fake.deps).addEvent(INPUT));
    const [call] = fake.rpcCalls('add_event');
    expect(Object.keys(call?.args ?? {})).toEqual(['p_input', 'p_event_id', 'p_request_id']);
    expect(call?.args.p_input).toEqual(INPUT);
    expect(view).toMatchObject({ addedByMember: true, organizer: null, createdBy: null });
  });

  it('fillEventDetails and dismissPlaceholder send the revision the person saw', async () => {
    const fake = createFakeSupabase({
      rpc: {
        fill_event_details: eventFixture({ revision: 3 }),
        dismiss_event_placeholder: eventFixture({ status: 'cancelled' }),
      },
    });
    const repo = createSupabaseEventRepository(fake.deps);
    await idempotent(() => repo.fillEventDetails(EVENT_ID, INPUT, 2));
    await idempotent(() => repo.dismissPlaceholder(EVENT_ID, 'Not real', 2));
    expect(fake.rpcCalls('fill_event_details')[0]?.args).toMatchObject({
      p_event_id: EVENT_ID,
      p_input: INPUT,
      p_expected_revision: 2,
    });
    expect(fake.rpcCalls('dismiss_event_placeholder')[0]?.args).toMatchObject({
      p_event_id: EVENT_ID,
      p_reason: 'Not real',
      p_expected_revision: 2,
    });
  });

  it('a second save of a placeholder is a conflict that carries the time and no person', async () => {
    const fake = createFakeSupabase({
      rpc: {
        fill_event_details: () =>
          fail({
            code: 'PT409',
            message: 'eventsOpenDb.errors.alreadyFilled',
            details: '{"filledAt":"2027-01-05T10:00:00.000Z"}',
          }),
      },
    });
    const error = await idempotent(() =>
      createSupabaseEventRepository(fake.deps).fillEventDetails(EVENT_ID, INPUT, 1),
    ).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ConflictError);
    expect(error).toMatchObject({
      reasonKey: 'eventsOpenDb.errors.alreadyFilled',
      params: { filledAt: '2027-01-05T10:00:00.000Z' },
    });
  });

  it('myEventPrompts reads my_event_prompts', async () => {
    const list = {
      total: 1,
      items: [
        {
          eventId: EVENT_ID,
          chapterId: CHAPTER_ID,
          scope: 'chapter',
          startsAt: '2027-03-10T15:00:00.000Z',
          titleBg: 'Среща',
          titleEn: null,
          revision: 1,
        },
      ],
    };
    const fake = createFakeSupabase({ rpc: { my_event_prompts: list } });
    expect(await createSupabaseEventRepository(fake.deps).myEventPrompts()).toEqual(list);
    expect(fake.rpcCalls('my_event_prompts')[0]?.args).toEqual({});
  });
});

describe('events.exportCalendar', () => {
  it('builds the file with the shared builder from the authorized view', async () => {
    const dto = eventFixture({ updatedAt: '2027-01-01T00:00:00.000Z' });
    const fake = createFakeSupabase({ rpc: { get_event: dto } });
    const ics = await createSupabaseEventRepository(fake.deps).exportCalendar(EVENT_ID);
    expect(ics).toEqual(buildCalendar(dto, { language: 'en', now: clock.nowIso() }));
    expect(ics.content).toContain('SEQUENCE:');
  });

  it('refuses a draft like the mock does', async () => {
    const fake = createFakeSupabase({
      rpc: { get_event: eventFixture({ status: 'draft', publishedAt: null }) },
    });
    await expect(
      createSupabaseEventRepository(fake.deps).exportCalendar(EVENT_ID),
    ).rejects.toBeInstanceOf(ConflictError);
  });
});
