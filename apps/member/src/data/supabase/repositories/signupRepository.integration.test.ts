/// <reference types="node" />
/**
 * M4a.11 integration test: signup against the local full stack
 * (`npm run test:integration -- signup`). The options are an anonymous RPC; the rest need the Edge
 * Function `signup` (M4b), so without it the adapter says "not connected yet".
 */
import { afterAll, describe, expect, it } from 'vitest';

import { ApiUnavailableError } from '@/data/errors';
import type { SignupInput } from '@/domain';

import { anonymousDeps, closeSignIns } from '../testing/stackSignIn';
import { createSupabaseSignupRepository } from './signupRepository';

afterAll(() => closeSignIns());

describe('signup against the stack', () => {
  it('lists the chapters and the consent versions without a session', async () => {
    const repo = createSupabaseSignupRepository(anonymousDeps());
    const options = await repo.options();
    expect(options.chapters.length).toBeGreaterThanOrEqual(4);
    expect(Object.keys(options.consentVersions).sort()).toEqual(['photo', 'privacy', 'terms']);
  });

  it('start is "not connected yet" while the function is not deployed', async () => {
    const repo = createSupabaseSignupRepository(anonymousDeps({ functionsEnabled: true }));
    const input: SignupInput = {
      memberType: 'active',
      firstName: 'Test',
      lastName: 'Person',
      email: 'nobody@example.org',
      phone: '+359000000000',
      birthDate: '2010-01-01',
      chapterId: 'c0a00000-0000-4000-8000-000000000001',
      demId: 'DEM-IT-1',
      childDemId: null,
      password: 'Strong!Pass2026',
      consents: { privacy: true, terms: true, photo: false },
    };
    expect(await repo.start(input).catch((e: unknown) => e)).toBeInstanceOf(ApiUnavailableError);
  });
});
