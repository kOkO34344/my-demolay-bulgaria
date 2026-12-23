import { afterEach, describe, expect, it, vi } from 'vitest';

import {
  chapterPeopleListSchema,
  enrichmentListSchema,
  peopleListSchema,
  personRestrictedSchema,
  personSetWaveSchema,
  personViewSchema,
} from '@db/contracts/people';

import { ForbiddenError, NotFoundError } from '@/data/errors';
import { idempotent } from '@/data/requestId';

import { createFakeSupabase, fail } from '../testing/fakeClient';
import { CHAPTER_ID, contractFixture, uuid } from '../testing/fixtures';
import { createSupabasePersonRepository } from './personRepository';

afterEach(() => vi.restoreAllMocks());

const text = (en: string, bg: string = en) => ({ en, bg });
const NOW = '2026-12-21T10:00:00.000Z';

function item(n: number, overrides: Record<string, unknown> = {}) {
  return {
    id: uuid(n),
    demId: n % 2 === 0 ? null : `DEM-BG-${n}`,
    displayName: text(`Person ${n}`, `Лице ${n}`),
    memberType: 'active',
    chapterId: CHAPTER_ID,
    chapterKind: 'chapter',
    diStatus: 'active',
    claimState: 'unclaimed',
    wave: null,
    hasEmail: true,
    hasPhone: true,
    hasBirthDate: true,
    isMinor: false,
    ageBand: '18_20',
    ...overrides,
  };
}
const page = (items: unknown[], total = items.length, p = 1, size = 25) =>
  contractFixture(peopleListSchema, { items, total, page: p, pageSize: size });

function view(overrides: Record<string, unknown> = {}) {
  return {
    id: uuid(800),
    demId: 'DEM-BG-800',
    firstName: text('Boris', 'Борис'),
    lastName: text('Ivanov', 'Иванов'),
    middleName: { en: null, bg: null },
    displayName: text('Boris Ivanov', 'Борис Иванов'),
    memberType: 'active',
    effectiveMemberType: 'senior',
    status: 'active',
    diStatus: 'active',
    advisorStatus: null,
    chapterId: CHAPTER_ID,
    chapterKind: 'chapter',
    chapterCode: 'C1',
    majorityOn: '2026-05-01',
    birthDate: '2005-05-01',
    birthDateSelfDeclared: false,
    email: 'boris.ivanov@example.org',
    phone: '+359888000800',
    address: { line: '1 Test St', city: 'Sofia', postalCode: '1000', country: 'BG' },
    positions: [{ code: 'MC', title: 'Master Councilor' }],
    wave: 2,
    claimState: 'unclaimed',
    claimedAt: null,
    claimSentAt: null,
    claimSendCount: 0,
    corrections: null,
    isMinor: false,
    ageBand: '21_29',
    source: 'di_csv',
    ledgerMatched: false,
    confirmFields: [],
    createdAt: NOW,
    updatedAt: NOW,
    ...overrides,
  };
}

describe('person list', () => {
  it('sends the SQL keys: query, chapter, type, claim state and the wave number', async () => {
    const fake = createFakeSupabase({ rpc: { people_list: page([item(1)], 40, 2, 10) } });
    const result = await createSupabasePersonRepository(fake.deps).list({
      search: '  boris ',
      chapterId: CHAPTER_ID,
      memberType: 'senior',
      claimState: 'invited',
      wave: 3,
      page: 2,
      pageSize: 10,
    });
    expect(fake.rpcCalls('people_list')[0]?.args).toEqual({
      p_query: {
        query: 'boris',
        chapterId: CHAPTER_ID,
        memberType: 'senior',
        claimState: 'invited',
        wave: 3,
        page: 2,
        pageSize: 10,
      },
    });
    expect(result).toMatchObject({ total: 40, page: 2, pageSize: 10 });
    expect(result.items[0]).toMatchObject({ id: uuid(1), displayName: text('Person 1', 'Лице 1') });
  });

  it('maps wave "none" to 0 and leaves out every "all"', async () => {
    const fake = createFakeSupabase({ rpc: { people_list: page([]) } });
    await createSupabasePersonRepository(fake.deps).list({
      wave: 'none',
      memberType: 'all',
      claimState: 'all',
    });
    expect(fake.rpcCalls('people_list')[0]?.args).toEqual({
      p_query: { wave: 0, page: 1, pageSize: 25 },
    });
    await createSupabasePersonRepository(fake.deps).list({ wave: 'all' });
    expect(fake.rpcCalls('people_list')[1]?.args).toEqual({ p_query: { page: 1, pageSize: 25 } });
  });

  it('keeps a row free of contact data and birth date', async () => {
    const fake = createFakeSupabase({ rpc: { people_list: page([item(1)]) } });
    const [row] = (await createSupabasePersonRepository(fake.deps).list({})).items;
    for (const key of ['email', 'phone', 'birthDate', 'address'])
      expect(row).not.toHaveProperty(key);
  });

  it('reads every page for the "no email" view, filters and pages it here', async () => {
    const rows = Array.from({ length: 130 }, (_, i) => item(i + 1, { hasEmail: i % 10 !== 0 }));
    const fake = createFakeSupabase({
      rpc: {
        people_list: (args: Record<string, unknown>) => {
          const q = args.p_query as { page: number; pageSize: number };
          return page(rows.slice((q.page - 1) * q.pageSize, q.page * q.pageSize), 130, q.page, 100);
        },
      },
    });
    const result = await createSupabasePersonRepository(fake.deps).list({
      noEmail: true,
      page: 2,
      pageSize: 5,
    });
    expect(fake.rpcCalls('people_list')).toHaveLength(2);
    expect(result.total).toBe(13);
    expect(result.items).toHaveLength(5);
    expect(result.items.every((row) => !row.hasEmail)).toBe(true);
  });

  it('sorts by wave locally when asked', async () => {
    const rows = [item(1, { wave: 3 }), item(2, { wave: 1 }), item(3, { wave: null })];
    const fake = createFakeSupabase({ rpc: { people_list: page(rows) } });
    const result = await createSupabasePersonRepository(fake.deps).list({ sort: 'wave' });
    expect(result.items.map((row) => row.wave)).toEqual([1, 3, null]);
  });

  it('turns a refusal into ForbiddenError', async () => {
    const fake = createFakeSupabase({
      rpc: {
        people_list: () =>
          fail({
            code: 'PT403',
            message: 'dbCore.errors.forbidden',
            details: null,
            hint: 'permission_denied',
          }),
      },
    });
    await expect(createSupabasePersonRepository(fake.deps).list({})).rejects.toBeInstanceOf(
      ForbiddenError,
    );
  });
});

describe('person get and restricted', () => {
  it('maps the core record: effective type, address columns, empty middle name', async () => {
    const fake = createFakeSupabase({
      rpc: { person_get: contractFixture(personViewSchema, view()) },
    });
    const person = await createSupabasePersonRepository(fake.deps).get(uuid(800));
    expect(fake.rpcCalls('person_get')[0]?.args).toEqual({ p_id: uuid(800) });
    expect(person).toMatchObject({
      memberType: 'senior',
      importedMemberType: 'active',
      addressLine: '1 Test St',
      city: 'Sofia',
      middleName: { en: '', bg: '' },
      hasEmail: true,
      wave: 2,
    });
  });

  it('is a read: no request id is sent to the audited reads', async () => {
    const fake = createFakeSupabase({
      rpc: { person_get: contractFixture(personViewSchema, view()) },
    });
    await idempotent(() => createSupabasePersonRepository(fake.deps).get(uuid(800)));
    expect(fake.rpcCalls('person_get')[0]?.args).not.toHaveProperty('p_request_id');
  });

  it('rejects a malformed id as not found without calling SQL', async () => {
    const fake = createFakeSupabase();
    const repo = createSupabasePersonRepository(fake.deps);
    await expect(repo.get('nope')).rejects.toBeInstanceOf(NotFoundError);
    await expect(repo.getRestricted('nope')).rejects.toBeInstanceOf(NotFoundError);
    expect(fake.rpcCalls()).toHaveLength(0);
  });

  it('maps the restricted record and an empty ledger row to null', async () => {
    const dto = contractFixture(personRestrictedSchema, {
      id: uuid(800),
      beliefAnswer: null,
      isMason: true,
      sponsorNames: ['Sponsor One'],
      sponsorLodge: 'Lodge',
      sponsorLodgeTown: 'Sofia',
      parent1Name: null,
      parent1Status: null,
      parent2Name: null,
      parent2Status: null,
      employerName: null,
      jobTitle: null,
      employerCity: null,
      spouseName: null,
      spouseJob: null,
      children: [],
      degreeDates: [{ degree: 'Initiatory', on: '2024-01-01' }],
      awards: [],
      advisoryCouncilHistory: [],
      diHistory: [],
      lccCourses: [],
      diSessions: [],
      socialNetworks: [],
      ledgerImport: {},
      extraColumns: { Note: 'x' },
    });
    const fake = createFakeSupabase({ rpc: { person_restricted_get: dto } });
    const restricted = await createSupabasePersonRepository(fake.deps).getRestricted(uuid(800));
    expect(restricted).toMatchObject({
      personId: uuid(800),
      isMason: true,
      ledgerImport: null,
      extraColumns: { Note: 'x' },
    });
    expect(restricted).not.toHaveProperty('id');
  });

  it('refuses the restricted record to a caller without the permission', async () => {
    const fake = createFakeSupabase({
      rpc: {
        person_restricted_get: () =>
          fail({
            code: 'PT403',
            message: 'peopleDb.errors.restrictedForbidden',
            details: null,
            hint: 'permission_denied',
          }),
      },
    });
    await expect(
      createSupabasePersonRepository(fake.deps).getRestricted(uuid(800)),
    ).rejects.toBeInstanceOf(ForbiddenError);
  });
});

describe('person update and wave', () => {
  it('sends the changed keys only, with the ambient request id last', async () => {
    const fake = createFakeSupabase({
      rpc: { person_update: contractFixture(personViewSchema, view()) },
    });
    const repo = createSupabasePersonRepository(fake.deps);
    await idempotent(() =>
      repo.update(uuid(800), { email: 'new@example.org', phone: null, city: undefined }),
    );
    const call = fake.rpcCalls('person_update')[0];
    expect(call?.args).toMatchObject({
      p_id: uuid(800),
      p: { email: 'new@example.org', phone: null },
    });
    expect(call?.args.p).not.toHaveProperty('city');
    expect(typeof call?.args.p_request_id).toBe('string');
    expect(Object.keys(call?.args ?? {}).at(-1)).toBe('p_request_id');
  });

  it('reuses one request id for the retry after a network failure', async () => {
    let tries = 0;
    const fake = createFakeSupabase({
      rpc: {
        person_update: () => {
          tries += 1;
          if (tries === 1) throw new TypeError('Failed to fetch');
          return contractFixture(personViewSchema, view());
        },
      },
    });
    await idempotent(() =>
      createSupabasePersonRepository(fake.deps).update(uuid(800), { phone: '+359888000999' }),
    );
    const calls = fake.rpcCalls('person_update');
    expect(calls).toHaveLength(2);
    expect(calls[1]?.args.p_request_id).toBe(calls[0]?.args.p_request_id);
  });

  it('sets a wave for distinct ids and answers the count', async () => {
    const fake = createFakeSupabase({
      rpc: { person_set_wave: contractFixture(personSetWaveSchema, { updated: 2, wave: 3 }) },
    });
    const result = await idempotent(() =>
      createSupabasePersonRepository(fake.deps).setWave([uuid(1), uuid(2), uuid(1)], 3),
    );
    expect(result).toEqual({ changed: 2 });
    expect(fake.rpcCalls('person_set_wave')[0]?.args).toMatchObject({
      p_ids: [uuid(1), uuid(2)],
      p_wave: 3,
    });
  });

  it('clears the wave with null', async () => {
    const fake = createFakeSupabase({
      rpc: { person_set_wave: contractFixture(personSetWaveSchema, { updated: 1, wave: null }) },
    });
    await idempotent(() => createSupabasePersonRepository(fake.deps).setWave([uuid(1)], null));
    expect(fake.rpcCalls('person_set_wave')[0]?.args.p_wave).toBeNull();
  });
});

describe('enrichment and chapter lists', () => {
  it('maps the enrichment rows by account and carries the person id SQL gives', async () => {
    const dto = contractFixture(enrichmentListSchema, {
      items: [
        {
          userId: uuid(5),
          personId: uuid(77),
          displayName: text('Asen Dimov', 'Асен Димов'),
          chapterId: CHAPTER_ID,
          chapterName: text('One', 'Първа'),
          interestsText: 'x'.repeat(60),
          studyWorkField: null,
          skillsToDevelop: null,
          preferredEventType: null,
          socialMedia: [{ network: 'x', handle: '@a' }],
          completedAt: NOW,
          skippedAt: null,
        },
      ],
      total: 1,
      page: 1,
      pageSize: 25,
    });
    const fake = createFakeSupabase({ rpc: { enrichment_list: dto } });
    const result = await createSupabasePersonRepository(fake.deps).listEnrichment({ page: 1 });
    expect(fake.rpcCalls('enrichment_list')[0]?.args).toEqual({
      p_query: { page: 1, pageSize: 25 },
    });
    expect(result.items[0]).toMatchObject({
      userId: uuid(5),
      personId: uuid(77),
      chapterId: CHAPTER_ID,
    });
    expect(result.items[0]).not.toHaveProperty('chapterName');
  });

  it('leaves the person id out for an account with no person record', async () => {
    const dto = contractFixture(enrichmentListSchema, {
      items: [
        {
          userId: uuid(6),
          personId: null,
          displayName: text('Bo Ivanov', 'Бо Иванов'),
          chapterId: CHAPTER_ID,
          chapterName: text('One', 'Първа'),
          interestsText: null,
          studyWorkField: null,
          skillsToDevelop: null,
          preferredEventType: null,
          socialMedia: [],
          completedAt: null,
          skippedAt: NOW,
        },
      ],
      total: 1,
      page: 1,
      pageSize: 25,
    });
    const fake = createFakeSupabase({ rpc: { enrichment_list: dto } });
    const result = await createSupabasePersonRepository(fake.deps).listEnrichment({ page: 1 });
    expect(result.items[0]).not.toHaveProperty('personId');
  });

  it('lists a chapter with the phone only as SQL gives it', async () => {
    const dto = contractFixture(chapterPeopleListSchema, {
      items: [
        {
          id: uuid(9),
          demId: null,
          displayName: text('Georgi', 'Георги'),
          memberType: 'advisor',
          claimState: 'invited',
          phone: '+359888000009',
          hasEmail: false,
        },
      ],
      total: 1,
      page: 1,
      pageSize: 50,
    });
    const fake = createFakeSupabase({ rpc: { chapter_people_list: dto } });
    const result = await createSupabasePersonRepository(fake.deps).listChapter(CHAPTER_ID, {});
    expect(fake.rpcCalls('chapter_people_list')[0]?.args).toEqual({
      p_chapter: CHAPTER_ID,
      p_query: { page: 1, pageSize: 50 },
    });
    expect(result.items[0]).toMatchObject({ phone: '+359888000009', hasEmail: false });
  });

  it('answers not found for a malformed chapter id', async () => {
    const fake = createFakeSupabase();
    await expect(
      createSupabasePersonRepository(fake.deps).listChapter('x', {}),
    ).rejects.toBeInstanceOf(NotFoundError);
  });
});
