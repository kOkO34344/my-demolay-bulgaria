/// <reference types="node" />
/**
 * M4a.11 integration test: onboarding and audience insights against the local full stack
 * (`npm run test:integration -- onboarding`). SQL applies the k rule (k = 5): a small group is
 * `null`, never a number (logic bug 7).
 */
import { afterAll, describe, expect, it } from 'vitest';

import { ForbiddenError, ValidationError } from '@/data/errors';
import type { Repositories } from '@/data/repositories';
import { e2eCredentials, personaTable, stackEnv } from '@/test/stack/env';

import { createSupabaseClient, createSwitchableStorage } from '../client';
import { createSupabaseRepositories } from '../index';
import type { SupabaseDeps } from '../rpc';
import { createUrlSigner } from '../storage';

const CH1 = 'c0a00000-0000-4000-8000-000000000001';
const CH2 = 'c0a00000-0000-4000-8000-000000000002';
const open: SupabaseDeps[] = [];

async function signIn(key: string, skipOnboarding = true): Promise<Repositories> {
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
  if (skipOnboarding) await deps.client.rpc('onboarding_skip');
  return repositories;
}

afterAll(() => {
  for (const deps of open) deps.signer.dispose();
});

describe('the questionnaire', () => {
  it('a member answers, and a parent is not asked about interests', async () => {
    const member = await signIn('u-member', false);
    const saved = await member.onboarding.submit({
      interests: ['sports', 'service'],
      availability: ['saturdays'],
      helpOffers: ['event_help'],
    });
    expect(saved).toMatchObject({
      state: 'completed',
      answers: { interests: ['service', 'sports'], availability: ['saturdays'] },
    });
    expect((await member.onboarding.mine()).state).toBe('completed');

    const parent = await signIn('u-parent', false);
    const refused = await parent.onboarding
      .submit({ interests: ['sports'], availability: [], helpOffers: [] })
      .catch((e: unknown) => e);
    expect(refused).toBeInstanceOf(ValidationError);
    expect((refused as ValidationError).fieldErrors).toHaveProperty('interests');
  });

  it('a required question needs at least one answer (pickOne, as a field error)', async () => {
    const member = await signIn('u-s01', false);
    const refused = await member.onboarding
      .submit({ interests: [], availability: [], helpOffers: [] })
      .catch((e: unknown) => e);
    expect(refused).toBeInstanceOf(ValidationError);
    expect((refused as ValidationError).fieldErrors).toMatchObject({
      interests: 'onboarding.errors.pickOne',
    });
  });

  it('"Later" is kept and never undoes a completed questionnaire', async () => {
    const member = await signIn('u-member', false);
    expect((await member.onboarding.skip()).state).toBe('completed');
  });
});

describe('audience insights', () => {
  it('a chapter officer with event.create reads their chapter; others are refused', async () => {
    const chairman = await signIn('u-advisor');
    const insights = await chairman.onboarding.insights({ chapterId: CH1 });
    expect(insights.chapterId).toBe(CH1);
    expect(insights.minGroupSize).toBe(5);
    await expect(chairman.onboarding.insights({ chapterId: CH2 })).rejects.toBeInstanceOf(
      ForbiddenError,
    );
    const secretary = await signIn('u-officer');
    await expect(secretary.onboarding.insights({ chapterId: CH1 })).rejects.toBeInstanceOf(
      ForbiddenError,
    );
  });

  it('shows no number under k = 5 anywhere, and hides answers for a chapter with few respondents', async () => {
    const national = await signIn('u-national-officer');
    const chapters = await national.chapters.list();
    let hiddenAnswers = 0;
    for (const chapter of chapters) {
      const insights = await national.onboarding.insights({ chapterId: chapter.id });
      const numbers = [
        insights.members,
        insights.respondents,
        ...Object.values(insights.interests),
        ...Object.values(insights.availability),
        ...Object.values(insights.ageBands),
        ...Object.values(insights.helpOffers),
      ].filter((n): n is number => n !== null);
      expect(
        numbers.every((n) => n >= 5),
        chapter.id,
      ).toBe(true);
      if (insights.suppressed) {
        expect(insights.members).toBeNull();
      }
      if (insights.respondents === null) {
        hiddenAnswers += 1;
        expect(Object.values(insights.interests).every((n) => n === null)).toBe(true);
      }
    }
    expect(hiddenAnswers).toBeGreaterThan(0);
  });

  it('the national total adds up only what each chapter released', async () => {
    const national = await signIn('u-national-officer');
    const chapters = await national.chapters.list();
    const all = await national.onboarding.insights({ chapterId: null });
    let released = 0;
    for (const chapter of chapters) {
      released += (await national.onboarding.insights({ chapterId: chapter.id })).members ?? 0;
    }
    expect(all.members).toBe(released);
  });
});
