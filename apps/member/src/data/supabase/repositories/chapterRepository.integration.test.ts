/// <reference types="node" />
/**
 * M4a.4 integration test: chapters against the local full stack
 * (`npm run test:integration -- chapters`). Signs in as the fixture personas.
 */
import { afterAll, describe, expect, it } from 'vitest';

import { ForbiddenError, NotFoundError } from '@/data/errors';
import type { Repositories } from '@/data/repositories';
import { idempotent } from '@/data/requestId';
import type { ChapterInput } from '@/domain';
import { e2eCredentials, personaTable, stackEnv } from '@/test/stack/env';

import { createSupabaseClient, createSwitchableStorage } from '../client';
import { createSupabaseRepositories } from '../index';
import type { SupabaseDeps } from '../rpc';
import { createUrlSigner } from '../storage';

const CH1 = 'c0a00000-0000-4000-8000-000000000001';
const CH2 = 'c0a00000-0000-4000-8000-000000000002';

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

describe('chapters', () => {
  it('lists every chapter by name for any member, ordered by English name', async () => {
    const repositories = await signIn('u-member');
    const list = await repositories.chapters.list();
    expect(list).toHaveLength(5);
    const names = list.map((c) => c.name.en);
    expect(names).toEqual([...names].sort());
  });

  it('u-member reads the own chapter with meeting details and active members; another is not found', async () => {
    const repositories = await signIn('u-member');
    const chapter = await repositories.chapters.get(CH1);
    expect(chapter.meeting).not.toBeNull();
    expect(chapter.memberCount).toBeGreaterThan(5);
    expect(chapter.leaders.length).toBeGreaterThan(0);
    for (const leader of chapter.leaders) expect(leader).not.toHaveProperty('canContact');
    await expect(repositories.chapters.get(CH2)).rejects.toBeInstanceOf(NotFoundError);
  });

  it('the list gives a null meeting where the caller has no chapter.read', async () => {
    const repositories = await signIn('u-member');
    const other = (await repositories.chapters.list()).find((c) => c.id === CH2);
    expect(other?.meeting).toBeNull();
  });

  it('memberCount counts active members only', async () => {
    const officer = await signIn('u-officer');
    const chapter = await officer.chapters.get(CH1);
    const roster = await officer.members.list({ chapterId: CH1, status: 'active', pageSize: 100 });
    expect(chapter.memberCount).toBe(roster.total);
  });

  it('u-national-officer gets the summaries of every chapter, sorted by name', async () => {
    const repositories = await signIn('u-national-officer');
    const summaries = await repositories.chapters.summaries();
    expect(summaries).toHaveLength(5);
    const names = summaries.map((s) => s.name.en);
    expect(names).toEqual([...names].sort());
    for (const s of summaries) {
      expect(s.memberCount).toBeGreaterThanOrEqual(s.activeMemberCount);
      expect(s.pendingApprovalCount).not.toBeNull();
    }
  });

  it('u-officer gets the summary of ch-1 only; u-member and u-parent are refused', async () => {
    const officer = await signIn('u-officer');
    expect((await officer.chapters.summaries()).map((s) => s.chapterId)).toEqual([CH1]);
    for (const key of ['u-member', 'u-parent']) {
      const repositories = await signIn(key);
      await expect(repositories.chapters.summaries()).rejects.toBeInstanceOf(ForbiddenError);
    }
  });

  it('u-admin updates a chapter record (audited) and a chapter chairman updates the own one', async () => {
    const admin = await signIn('u-admin');
    const current = await admin.chapters.get(CH2);
    const input = (c: typeof current): ChapterInput => ({
      slug: c.slug,
      name: c.name,
      city: c.city,
      description: c.description,
      foundedAt: c.foundedAt,
      meeting: c.meeting ?? {
        schedule: { en: 'x', bg: 'x' },
        venue: { en: 'x', bg: 'x' },
        address: { en: '', bg: '' },
        notes: null,
      },
      status: c.status,
      imageUrl: null,
    });
    const original = input(current);
    try {
      const updated = await idempotent(() =>
        admin.chapters.update(CH2, {
          ...original,
          meeting: {
            ...original.meeting,
            schedule: { en: 'Every first Saturday', bg: 'Всяка първа събота' },
          },
        }),
      );
      expect(updated.meeting?.schedule.en).toBe('Every first Saturday');
    } finally {
      await idempotent(() => admin.chapters.update(CH2, original));
    }
    const chairman = await signIn('u-advisor');
    await expect(chairman.chapters.update(CH2, original)).rejects.toBeInstanceOf(ForbiddenError);
    const own = input(await chairman.chapters.get(CH1));
    await expect(idempotent(() => chairman.chapters.update(CH1, own))).resolves.toMatchObject({
      id: CH1,
    });
  });

  it('create is for national administrators; a taken slug is the slugTaken conflict', async () => {
    const admin = await signIn('u-admin');
    const current = await admin.chapters.get(CH1);
    const base: ChapterInput = {
      slug: current.slug,
      name: current.name,
      city: current.city,
      description: current.description,
      foundedAt: current.foundedAt,
      meeting: current.meeting ?? {
        schedule: { en: 'x', bg: 'x' },
        venue: { en: 'x', bg: 'x' },
        address: { en: '', bg: '' },
        notes: null,
      },
      status: 'active',
      imageUrl: null,
    };
    await expect(idempotent(() => admin.chapters.create(base))).rejects.toMatchObject({
      messageKey: 'dbCore.errors.slugTaken',
    });
    const officer = await signIn('u-officer');
    await expect(
      idempotent(() => officer.chapters.create({ ...base, slug: 'officer-chapter' })),
    ).rejects.toBeInstanceOf(ForbiddenError);
  });
});
