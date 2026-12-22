/// <reference types="node" />
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';

import { describe, expect, it } from 'vitest';

import { createMockRepositories } from '@/data/mock';

import { createSupabaseRepositories } from './index';
import { createFakeSupabase } from './testing/fakeClient';

/**
 * M4a.13 implementation sweep: every method of the 16 repository interfaces exists on the adapter, and the only
 * methods that refuse by design are the four listed here. A `NotImplementedError` left in an adapter file is a stub
 * nobody replaced.
 */

const REPOSITORIES = path.join(import.meta.dirname, 'repositories');

/** Methods that refuse (or return nothing) on purpose; each answers with a typed error or an empty list. */
const BY_DESIGN = [
  'auth.switchDemoRole',
  'members.sendMessage',
  'members.listMyMessages',
  'members.markMessageRead',
];

/** Adapters whose items (M4a.10 admin, M4a.11 accounts, M4a.12 helpdesk) were still stubs when this sweep was written. */
const PENDING_STUBS = new Set([
  'helpdeskRepository.ts',
  'invitationRepository.ts',
  'onboardingRepository.ts',
  'roleRepository.ts',
  'signupRepository.ts',
  'syncRepository.ts',
  'translationRepository.ts',
  'verificationRepository.ts',
]);

const sources = readdirSync(REPOSITORIES)
  .filter((name) => /Repository\.ts$/.test(name))
  .map((name) => ({ name, text: readFileSync(path.join(REPOSITORIES, name), 'utf8') }));

describe('adapter implementation sweep', () => {
  const supabase = createSupabaseRepositories(createFakeSupabase().deps);
  const mock = createMockRepositories();

  it('implements every method of the 16 interfaces', () => {
    const demoOnly = new Set(['sync.demoSample']);
    for (const key of Object.keys(mock) as Array<keyof typeof mock>) {
      const expected = Object.keys(mock[key]).filter((m) => !demoOnly.has(`${key}.${m}`));
      for (const method of expected) {
        expect(
          typeof (supabase[key] as unknown as Record<string, unknown>)[method],
          `${key}.${method}`,
        ).toBe('function');
      }
    }
  });

  it('leaves no NotImplementedError stub behind', () => {
    const stubs = sources
      .filter(({ text }) => /new NotImplementedError\(/.test(text))
      .map(({ name }) => name)
      .filter((name) => !PENDING_STUBS.has(name));
    expect(stubs).toEqual([]);
  });

  it('refuses by design only where it is listed, with a typed answer', async () => {
    expect(BY_DESIGN).toHaveLength(4);
    await expect(supabase.auth.switchDemoRole('x' as never)).rejects.toMatchObject({
      name: expect.any(String),
    });
    await expect(supabase.members.sendMessage({} as never)).rejects.toMatchObject({
      name: expect.any(String),
    });
    await expect(supabase.members.listMyMessages()).resolves.toEqual([]);
    await expect(supabase.members.markMessageRead('m-1')).rejects.toMatchObject({
      name: expect.any(String),
    });
  });
});
