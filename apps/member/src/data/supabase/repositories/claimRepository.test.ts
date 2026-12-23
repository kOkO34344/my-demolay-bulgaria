import { afterEach, describe, expect, it, vi } from 'vitest';

import { claimMineSchema, enrichmentMineSchema } from '@db/contracts/people';

import { ConflictError, ValidationError } from '@/data/errors';
import { idempotent } from '@/data/requestId';

import { createFakeSupabase, fail } from '../testing/fakeClient';
import { CHAPTER_ID, contractFixture, uuid } from '../testing/fixtures';
import { createSupabaseClaimRepository } from './claimRepository';

afterEach(() => vi.restoreAllMocks());

const text = (en: string, bg: string = en) => ({ en, bg });
const NOW = '2026-12-21T10:00:00.000Z';

function mine(overrides: Record<string, unknown> = {}, step = 'confirm') {
  return contractFixture(claimMineSchema, {
    person: {
      id: uuid(40),
      demId: 'DEM-BG-40',
      firstName: text('Vasil', 'Васил'),
      lastName: text('Stoyanov', 'Стоянов'),
      memberType: 'active',
      chapterId: CHAPTER_ID,
      chapterKind: 'chapter',
      chapterName: text('One', 'Първа'),
      birthDate: '2008-02-02',
      email: 'vasil@example.org',
      phone: null,
      address: { line: null, city: null, postalCode: null, country: null },
      confirmedAt: null,
      corrections: null,
      ...overrides,
    },
    missingFields: ['phone', 'address'],
    confirmFields: [],
    step,
  });
}

const enrichment = (overrides: Record<string, unknown> = {}) =>
  contractFixture(enrichmentMineSchema, {
    answered: false,
    interestsText: null,
    studyWorkField: null,
    skillsToDevelop: null,
    preferredEventType: null,
    socialMedia: [],
    completedAt: null,
    skippedAt: null,
    ...overrides,
  });

describe('claim mine', () => {
  it('maps the own record and the missing fields', async () => {
    const fake = createFakeSupabase({ rpc: { claim_mine: mine() } });
    const record = await createSupabaseClaimRepository(fake.deps).mine();
    expect(fake.rpcCalls('claim_mine')[0]?.args).toEqual({});
    expect(record).toMatchObject({
      personId: uuid(40),
      missingFields: ['phone', 'address'],
      step: 'confirm',
      addressLine: null,
      isMinor: false,
    });
    expect(record).not.toHaveProperty('ledgerImport');
  });

  it('is null for a member without a person record', async () => {
    const fake = createFakeSupabase({
      rpc: { claim_mine: { person: null, missingFields: [], confirmFields: [], step: 'done' } },
    });
    expect(await createSupabaseClaimRepository(fake.deps).mine()).toBeNull();
  });
});

describe('first sign-in questions', () => {
  it('maps the open questions of the own record', async () => {
    const dto = { ...mine(), confirmFields: ['chapter', 'birthDate'] };
    const fake = createFakeSupabase({ rpc: { claim_mine: dto } });
    expect((await createSupabaseClaimRepository(fake.deps).mine())?.confirmFields).toEqual([
      'chapter',
      'birthDate',
    ]);
  });

  it('lists the chapters to pick from', async () => {
    const fake = createFakeSupabase({
      rpc: { claim_chapter_options: [{ id: CHAPTER_ID, name: text('One', 'Първа') }] },
    });
    expect(await createSupabaseClaimRepository(fake.deps).chapterOptions()).toEqual([
      { id: CHAPTER_ID, name: text('One', 'Първа') },
    ]);
    expect(fake.rpcCalls('claim_chapter_options')[0]?.args).toEqual({});
  });

  it('picks a chapter with the request id last', async () => {
    const fake = createFakeSupabase({ rpc: { claim_chapter_pick: mine({}, 'enrichment') } });
    const record = await idempotent(() =>
      createSupabaseClaimRepository(fake.deps).pickChapter(CHAPTER_ID),
    );
    const call = fake.rpcCalls('claim_chapter_pick')[0];
    expect(call?.args.p_chapter).toBe(CHAPTER_ID);
    expect(Object.keys(call?.args ?? {}).at(-1)).toBe('p_request_id');
    expect(record.personId).toBe(uuid(40));
  });

  it('confirms the birth date with the request id last', async () => {
    const fake = createFakeSupabase({ rpc: { claim_birth_date_confirm: mine({}, 'photo') } });
    await idempotent(() => createSupabaseClaimRepository(fake.deps).confirmBirthDate('2005-05-06'));
    const call = fake.rpcCalls('claim_birth_date_confirm')[0];
    expect(call?.args.p_birth_date).toBe('2005-05-06');
    expect(Object.keys(call?.args ?? {}).at(-1)).toBe('p_request_id');
  });

  it('maps the refusal of a date that makes an adult a minor to a conflict', async () => {
    const fake = createFakeSupabase({
      rpc: {
        claim_birth_date_confirm: () =>
          fail({
            code: 'PT409',
            message: 'peopleDb.errors.birthDateNeedsAdmin',
            details: null,
            hint: null,
          }),
      },
    });
    await expect(
      idempotent(() => createSupabaseClaimRepository(fake.deps).confirmBirthDate('2012-01-01')),
    ).rejects.toBeInstanceOf(ConflictError);
  });
});

describe('claim confirm', () => {
  it('sends only the keys given, the address as an object and the request id last', async () => {
    const fake = createFakeSupabase({ rpc: { claim_confirm: mine({}, 'photo') } });
    const record = await idempotent(() =>
      createSupabaseClaimRepository(fake.deps).confirm({
        corrections: 'Name has a typo',
        addressLine: '1 Test St',
        city: 'Sofia',
        birthDate: '2009-05-05',
        parentEmail: 'parent@example.org',
      }),
    );
    const call = fake.rpcCalls('claim_confirm')[0];
    expect(call?.args.p).toEqual({
      corrections: 'Name has a typo',
      birthDate: '2009-05-05',
      parentEmail: 'parent@example.org',
      address: { line: '1 Test St', city: 'Sofia' },
    });
    expect(typeof call?.args.p_request_id).toBe('string');
    expect(Object.keys(call?.args ?? {}).at(-1)).toBe('p_request_id');
    expect(record.step).toBe('photo');
  });

  it('sends nothing for an empty confirmation', async () => {
    const fake = createFakeSupabase({ rpc: { claim_confirm: mine() } });
    await idempotent(() => createSupabaseClaimRepository(fake.deps).confirm({}));
    expect(fake.rpcCalls('claim_confirm')[0]?.args.p).toEqual({});
  });

  it('maps a birth date already on file to a conflict and a missing parent email to validation', async () => {
    const conflict = createFakeSupabase({
      rpc: {
        claim_confirm: () =>
          fail({
            code: 'PT409',
            message: 'peopleDb.errors.birthDateOnFile',
            details: null,
            hint: null,
          }),
      },
    });
    await expect(
      idempotent(() =>
        createSupabaseClaimRepository(conflict.deps).confirm({ birthDate: '2001-01-01' }),
      ),
    ).rejects.toBeInstanceOf(ConflictError);
    const invalid = createFakeSupabase({
      rpc: {
        claim_confirm: () =>
          fail({
            code: 'PT422',
            message: 'peopleDb.errors.parentEmailRequired',
            details: JSON.stringify({ field: 'parentEmail' }),
            hint: null,
          }),
      },
    });
    await expect(
      idempotent(() =>
        createSupabaseClaimRepository(invalid.deps).confirm({ birthDate: '2012-01-01' }),
      ),
    ).rejects.toBeInstanceOf(ValidationError);
  });
});

describe('steps and enrichment', () => {
  it('sets the step without a request id', async () => {
    const fake = createFakeSupabase({ rpc: { claim_set_step: mine({}, 'enrichment') } });
    await idempotent(() => createSupabaseClaimRepository(fake.deps).setStep('enrichment'));
    expect(fake.rpcCalls('claim_set_step')[0]?.args).toEqual({ p_step: 'enrichment' });
  });

  it('reads the answers, or null before any answer or skip', async () => {
    const empty = createFakeSupabase({ rpc: { enrichment_mine: enrichment() } });
    expect(await createSupabaseClaimRepository(empty.deps).enrichment()).toBeNull();
    const answered = createFakeSupabase({
      rpc: {
        enrichment_mine: enrichment({
          answered: true,
          interestsText: 'x'.repeat(55),
          completedAt: NOW,
        }),
      },
    });
    expect(await createSupabaseClaimRepository(answered.deps).enrichment()).toMatchObject({
      completedAt: NOW,
      skippedAt: null,
    });
  });

  it('submits the answers with no audit id and returns what was stored', async () => {
    const fake = createFakeSupabase({
      rpc: {
        enrichment_submit: enrichment({
          answered: true,
          interestsText: 'x'.repeat(55),
          socialMedia: [{ network: 'x', handle: '@v' }],
          completedAt: NOW,
        }),
      },
    });
    const answers = await idempotent(() =>
      createSupabaseClaimRepository(fake.deps).submitEnrichment({
        interestsText: 'x'.repeat(55),
        studyWorkField: null,
        skillsToDevelop: null,
        preferredEventType: null,
        socialMedia: [{ network: 'x', handle: '@v' }],
      }),
    );
    const call = fake.rpcCalls('enrichment_submit')[0];
    expect(call?.args).not.toHaveProperty('p_request_id');
    expect(call?.args.p).toMatchObject({ interestsText: 'x'.repeat(55) });
    expect(answers.completedAt).toBe(NOW);
  });

  it('turns a length refusal into ValidationError', async () => {
    const fake = createFakeSupabase({
      rpc: {
        enrichment_submit: () =>
          fail({
            code: 'PT422',
            message: 'peopleDb.errors.enrichmentLength',
            details: JSON.stringify({ interestsText: { min: 50, max: 500 } }),
            hint: null,
          }),
      },
    });
    await expect(
      createSupabaseClaimRepository(fake.deps).submitEnrichment({
        interestsText: 'short',
        studyWorkField: null,
        skillsToDevelop: null,
        preferredEventType: null,
        socialMedia: [],
      }),
    ).rejects.toBeInstanceOf(ValidationError);
  });

  it('skips', async () => {
    const fake = createFakeSupabase({ rpc: { enrichment_skip: enrichment({ skippedAt: NOW }) } });
    await expect(
      createSupabaseClaimRepository(fake.deps).skipEnrichment(),
    ).resolves.toBeUndefined();
    expect(fake.rpcCalls('enrichment_skip')).toHaveLength(1);
  });
});
