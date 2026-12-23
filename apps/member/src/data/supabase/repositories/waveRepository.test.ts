import { FunctionsHttpError } from '@supabase/supabase-js';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { claimSendRequestSchema } from '@db/contracts/functions';
import { waveCloseSchema, wavePreviewSchema, wavesListSchema } from '@db/contracts/people';

import { ApiUnavailableError, ConflictError, ForbiddenError } from '@/data/errors';
import { idempotent } from '@/data/requestId';

import { createFakeSupabase, fail } from '../testing/fakeClient';
import { CHAPTER_ID, contractFixture, uuid } from '../testing/fixtures';
import { createSupabaseWaveRepository } from './waveRepository';

afterEach(() => vi.restoreAllMocks());

const text = (en: string, bg: string = en) => ({ en, bg });

const WAVES = contractFixture(wavesListSchema, [
  {
    wave: 1,
    label: text('Wave 1', 'Вълна 1'),
    status: 'open',
    opensOn: '2027-01-10',
    openedAt: '2026-12-21T10:00:00.000Z',
    peopleCount: 30,
    claimedCount: 5,
    invitedCount: 12,
  },
  {
    wave: 2,
    label: text('Wave 2', 'Вълна 2'),
    status: 'planned',
    opensOn: null,
    openedAt: null,
    peopleCount: 0,
    claimedCount: 0,
    invitedCount: 0,
  },
]);

const PREVIEW = contractFixture(wavePreviewSchema, {
  wave: 1,
  inWave: 30,
  eligible: 10,
  withoutEmail: 3,
  withoutDemId: 1,
  alreadyInvited: 12,
  alreadyClaimed: 4,
  minorsAmongEligible: 2,
  perChapter: [{ chapterId: CHAPTER_ID, name: text('One', 'Първа'), inWave: 30, eligible: 10 }],
});

const answer = { wave: 1, sent: 8, failed: 1, skipped: 1, delivery: 'email' };

describe('waves list, preview and close', () => {
  it('lists the waves with the people count', async () => {
    const fake = createFakeSupabase({ rpc: { waves_list: WAVES } });
    const waves = await createSupabaseWaveRepository(fake.deps).list();
    expect(waves[0]).toEqual({
      wave: 1,
      label: text('Wave 1', 'Вълна 1'),
      opensOn: '2027-01-10',
      status: 'open',
      openedAt: '2026-12-21T10:00:00.000Z',
      people: 30,
    });
    expect(waves).toHaveLength(2);
  });

  it('previews counts only and bounds the reminders by the invited people', async () => {
    const fake = createFakeSupabase({ rpc: { wave_preview: PREVIEW } });
    const preview = await createSupabaseWaveRepository(fake.deps).preview(1, {
      chapterId: CHAPTER_ID,
    });
    expect(fake.rpcCalls('wave_preview')[0]?.args).toEqual({
      p_wave: 1,
      p_filter: { chapterId: CHAPTER_ID },
    });
    expect(preview).toMatchObject({ eligible: 10, remindable: 12, withoutEmail: 3 });
    expect(preview.perChapter).toEqual([{ chapterId: CHAPTER_ID, eligible: 10 }]);
    expect(JSON.stringify(preview)).not.toMatch(/name/i);
  });

  it('closes with the request id and answers the wave row', async () => {
    const fake = createFakeSupabase({
      rpc: {
        wave_close: contractFixture(waveCloseSchema, { wave: 1, status: 'closed' }),
        waves_list: [{ ...WAVES[0], status: 'closed' }, WAVES[1]],
      },
    });
    const wave = await idempotent(() => createSupabaseWaveRepository(fake.deps).close(1));
    const call = fake.rpcCalls('wave_close')[0];
    expect(call?.args.p_wave).toBe(1);
    expect(typeof call?.args.p_request_id).toBe('string');
    expect(wave.status).toBe('closed');
  });

  it('turns an already closed wave into a conflict', async () => {
    const fake = createFakeSupabase({
      rpc: {
        wave_close: () =>
          fail({ code: 'PT409', message: 'peopleDb.errors.waveClosed', details: null, hint: null }),
      },
    });
    await expect(
      idempotent(() => createSupabaseWaveRepository(fake.deps).close(1)),
    ).rejects.toBeInstanceOf(ConflictError);
  });
});

describe('open, remind and send one (the claim-send function)', () => {
  it('opens a wave through the function with the request id and counts only', async () => {
    const handler = vi.fn((_body: unknown) => answer);
    const fake = createFakeSupabase({
      env: { functionsEnabled: true },
      functions: { 'claim-send': handler },
    });
    const result = await idempotent(() =>
      createSupabaseWaveRepository(fake.deps).open(1, {
        filter: { chapterId: CHAPTER_ID },
        confirm: true,
      }),
    );
    const body = handler.mock.calls[0]?.[0] as Record<string, unknown>;
    expect(claimSendRequestSchema.safeParse(body).success).toBe(true);
    expect(body).toMatchObject({ wave: 1, chapterId: CHAPTER_ID });
    expect(body).not.toHaveProperty('reminder');
    expect(typeof body.requestId).toBe('string');
    expect(result).toEqual({ wave: 1, sent: 8, skipped: 2, delivery: 'email' });
    expect(result).not.toHaveProperty('links');
  });

  it('uses one request id per user action and a new one for the next', async () => {
    const handler = vi.fn((_body: unknown) => answer);
    const fake = createFakeSupabase({
      env: { functionsEnabled: true },
      functions: { 'claim-send': handler },
    });
    const repo = createSupabaseWaveRepository(fake.deps);
    await idempotent(() => repo.open(1, { confirm: true }));
    await idempotent(() => repo.open(1, { confirm: true }));
    const ids = handler.mock.calls.map(([body]) => (body as { requestId: string }).requestId);
    expect(new Set(ids).size).toBe(2);
  });

  it('marks a reminder and passes at most the named people', async () => {
    const handler = vi.fn((_body: unknown) => answer);
    const fake = createFakeSupabase({
      env: { functionsEnabled: true },
      functions: { 'claim-send': handler },
    });
    await idempotent(() =>
      createSupabaseWaveRepository(fake.deps).remind(2, {
        filter: { personIds: [uuid(1), uuid(2)] },
        confirm: true,
      }),
    );
    expect(handler.mock.calls[0]?.[0]).toMatchObject({
      wave: 2,
      reminder: true,
      personIds: [uuid(1), uuid(2)],
    });
  });

  it('sends one link without a wave: the function reads the person wave', async () => {
    const handler = vi.fn((_body: unknown) => ({ ...answer, sent: 1, failed: 0, skipped: 0 }));
    const fake = createFakeSupabase({
      env: { functionsEnabled: true },
      functions: { 'claim-send': handler },
    });
    const result = await idempotent(() => createSupabaseWaveRepository(fake.deps).sendOne(uuid(7)));
    const body = handler.mock.calls[0]?.[0] as Record<string, unknown>;
    expect(body).toMatchObject({ personIds: [uuid(7)] });
    expect(body).not.toHaveProperty('wave');
    expect(claimSendRequestSchema.safeParse(body).success).toBe(true);
    expect(result.sent).toBe(1);
  });

  it('is "not connected yet" without the functions flag', async () => {
    const fake = createFakeSupabase();
    await expect(
      idempotent(() => createSupabaseWaveRepository(fake.deps).open(1, { confirm: true })),
    ).rejects.toBeInstanceOf(ApiUnavailableError);
  });

  it('turns the function refusal (403) into ForbiddenError', async () => {
    const fake = createFakeSupabase({
      env: { functionsEnabled: true },
      functions: {
        'claim-send': () => {
          throw new FunctionsHttpError(
            new Response(
              JSON.stringify({ error: { status: 403, key: 'edgeErrors.errors.forbidden' } }),
              { status: 403 },
            ),
          );
        },
      },
    });
    await expect(
      idempotent(() => createSupabaseWaveRepository(fake.deps).open(1, { confirm: true })),
    ).rejects.toBeInstanceOf(ForbiddenError);
  });

  it('refuses an answer that is not the counts contract', async () => {
    const fake = createFakeSupabase({
      env: { functionsEnabled: true },
      functions: { 'claim-send': () => ({ ...answer, links: ['x'] }) },
    });
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    await expect(
      idempotent(() => createSupabaseWaveRepository(fake.deps).open(1, { confirm: true })),
    ).rejects.toBeTruthy();
  });
});
