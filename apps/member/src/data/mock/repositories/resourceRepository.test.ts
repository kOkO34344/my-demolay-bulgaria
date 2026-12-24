import { describe, expect, it, vi } from 'vitest';

import { ForbiddenError, NotFoundError, type ValidationError } from '@/data/errors';
import { db } from '@/data/store';
import type { ResourceInput } from '@/domain';

import { SEED_IDS } from '../seed';
import { auditEntries, notificationsOf, signInAs } from '../testing';

import { createMockResourceRepository } from './resourceRepository';

const resources = createMockResourceRepository();
const R = SEED_IDS.resources;

const input = (overrides: Partial<ResourceInput> = {}): ResourceInput => ({
  translations: {
    en: { title: 'Autumn rota', description: 'Who opens the hall each week.' },
    bg: { title: 'Есенен график', description: 'Кой отключва залата всяка седмица.' },
  },
  category: 'meetings',
  language: 'both',
  fileType: 'xlsx',
  fileName: 'autumn-rota.xlsx',
  fileSize: 18_432,
  version: '1.0',
  chapterId: 'ch-1',
  visibility: 'all_members',
  ...overrides,
});

describe('resource repository', () => {
  it('members see active, all-member resources of their scope only', async () => {
    signInAs('active_member');
    const ids = (await resources.list()).map((r) => r.id);
    expect(ids).toContain(R.chapterSpecific);
    expect(ids).not.toContain(R.leadershipOnly);
    expect(ids).not.toContain(R.archived);
    await expect(resources.get(R.leadershipOnly)).rejects.toBeInstanceOf(NotFoundError);
    signInAs('chapter_secretary');
    expect((await resources.list()).map((r) => r.id)).toContain(R.leadershipOnly);
  });

  it('filters by category, language, scope and search', async () => {
    signInAs('active_member');
    const forms = await resources.list({ category: 'forms' });
    expect(forms.length).toBeGreaterThan(0);
    expect(forms.every((r) => r.category === 'forms')).toBe(true);
    const bulgarian = await resources.list({ language: 'bg' });
    expect(bulgarian.every((r) => r.language === 'bg' || r.language === 'both')).toBe(true);
    const chapter = await resources.list({ scope: 'chapter' });
    expect(chapter.every((r) => r.chapterId === 'ch-1')).toBe(true);
    const national = await resources.list({ scope: 'national' });
    expect(national.every((r) => r.chapterId === null)).toBe(true);
    expect((await resources.list({ search: 'принципа' })).length).toBeGreaterThan(0);
  });

  it('officers upload chapter resources → audit + chapter notified', async () => {
    signInAs('chapter_secretary');
    const view = await resources.create(input());
    expect(view).toMatchObject({ status: 'active', uploadedBy: 'u-officer', downloadCount: 0 });
    expect(auditEntries('resource.created', view.id)).toHaveLength(1);
    expect(notificationsOf('u-member')[0]).toMatchObject({
      category: 'resources',
      link: { entityType: 'resource', entityId: view.id },
    });
    expect(notificationsOf('u-p01').some((n) => n.link?.entityId === view.id)).toBe(false);
  });

  it('officers cannot upload national resources; members cannot upload at all', async () => {
    signInAs('chapter_secretary');
    await expect(resources.create(input({ chapterId: null }))).rejects.toBeInstanceOf(
      ForbiddenError,
    );
    signInAs('active_member');
    await expect(resources.create(input())).rejects.toBeInstanceOf(ForbiddenError);
    await expect(resources.archive(R.chapterSpecific)).rejects.toBeInstanceOf(ForbiddenError);
  });

  it('validates metadata with i18n keys', async () => {
    signInAs('chapter_secretary');
    const error = await resources
      .create(input({ version: 'v2', fileSize: 0 }))
      .catch((e: unknown) => e);
    expect((error as ValidationError).fieldErrors).toEqual({
      version: 'messages.validation.versionFormat',
      fileSize: 'validation.tooSmall|{"count":1}',
    });
  });

  it('updates, archives and restores with audit entries', async () => {
    signInAs('chapter_secretary');
    const current = await resources.get(R.chapterSpecific);
    const updated = await resources.update(R.chapterSpecific, {
      ...input(),
      translations: current.translations,
      category: 'new_members',
      version: '2.0',
    });
    expect(updated).toMatchObject({ version: '2.0', category: 'new_members' });
    expect((await resources.archive(R.chapterSpecific)).status).toBe('archived');
    signInAs('active_member');
    expect((await resources.list()).map((r) => r.id)).not.toContain(R.chapterSpecific);
    signInAs('chapter_secretary');
    expect((await resources.list({ includeArchived: true })).map((r) => r.id)).toContain(
      R.chapterSpecific,
    );
    expect((await resources.restore(R.chapterSpecific)).status).toBe('active');
    for (const action of ['resource.updated', 'resource.archived', 'resource.restored'] as const) {
      expect(auditEntries(action, R.chapterSpecific)).toHaveLength(1);
    }
  });

  it('simulated downloads count, and archived files cannot be downloaded', async () => {
    signInAs('active_member');
    const before = db.require('resources', R.chapterSpecific).downloadCount;
    const ticket = await resources.download(R.chapterSpecific);
    expect(ticket).toMatchObject({
      resourceId: R.chapterSpecific,
      simulated: true,
      url: null,
    });
    expect(db.require('resources', R.chapterSpecific).downloadCount).toBe(before + 1);
    signInAs('sysadmin');
    await expect(resources.download(R.archived)).rejects.toMatchObject({
      reason: 'invalid_transition',
    });
  });

  it('the download counter is incremented by an updater that re-reads the row in a transaction', async () => {
    signInAs('active_member');
    const spy = vi.spyOn(db, 'update');
    const transaction = vi.spyOn(db, 'transaction');
    await resources.download(R.chapterSpecific);
    const call = spy.mock.calls.find((c) => c[0] === 'resources' && c[1] === R.chapterSpecific);
    expect(typeof call?.[2]).toBe('function');
    expect(transaction).toHaveBeenCalled();
    spy.mockRestore();
    transaction.mockRestore();
    // Smoke test: N downloads add N.
    const before = db.require('resources', R.chapterSpecific).downloadCount;
    await Promise.all([1, 2, 3].map(() => resources.download(R.chapterSpecific)));
    expect(db.require('resources', R.chapterSpecific).downloadCount).toBe(before + 3);
  });

  it('a ritual download is audited and carries the reader the file is watermarked for', async () => {
    signInAs('active_member');
    const ticket = await resources.download('res-ritual-initiatory');
    expect(ticket.watermarkedFor).toMatchObject({ en: 'Martin Georgiev' });
    expect(auditEntries('resource.downloaded', 'res-ritual-initiatory')).toHaveLength(1);
    const plain = await resources.download(R.chapterSpecific);
    expect(plain.watermarkedFor).toBeNull();
    expect(auditEntries('resource.downloaded', R.chapterSpecific)).toHaveLength(0);
  });

  it('reading a file takes the same path as a download: same decision, count and ritual audit', async () => {
    signInAs('active_member');
    const before = db.require('resources', 'res-ritual-initiatory').downloadCount;
    const file = await resources.readFile('res-ritual-initiatory');
    expect(file.ticket.watermarkedFor).toMatchObject({ en: 'Martin Georgiev' });
    expect(new TextDecoder().decode(file.bytes.slice(0, 5))).toBe('%PDF-');
    expect(db.require('resources', 'res-ritual-initiatory').downloadCount).toBe(before + 1);
    expect(auditEntries('resource.downloaded', 'res-ritual-initiatory')).toHaveLength(1);
    // A resource the reader may not see is refused exactly as a download is.
    await expect(resources.readFile(R.leadershipOnly)).rejects.toBeInstanceOf(NotFoundError);
  });

  it('an archived resource cannot be updated (restore it first)', async () => {
    signInAs('sysadmin');
    await expect(resources.update(R.archived, input({ chapterId: null }))).rejects.toMatchObject({
      reason: 'invalid_transition',
    });
  });

  it('only national uploaders create or re-categorise a resource into rituals', async () => {
    signInAs('chapter_secretary');
    await expect(resources.create(input({ category: 'rituals' }))).rejects.toBeInstanceOf(
      ForbiddenError,
    );
    await expect(
      resources.update(R.chapterSpecific, input({ category: 'rituals' })),
    ).rejects.toBeInstanceOf(ForbiddenError);
    signInAs('sysadmin');
    const view = await resources.create(input({ category: 'rituals', chapterId: null }));
    expect(view.category).toBe('rituals');
  });

  it('a chapter uploader cannot swap the file or move a ritual, but may edit its text', async () => {
    const ritual = {
      ...db.require('resources', 'res-ritual-initiatory'),
      id: 'res-chapter-ritual-test',
      chapterId: 'ch-1',
      uploadedBy: 'u-officer',
      status: 'active' as const,
    };
    db.upsert('resources', ritual);
    const edit = input({ category: 'rituals', version: '0.2', chapterId: 'ch-1' });
    signInAs('chapter_secretary');
    const file = new File(['x'], 'new-ritual.pdf', { type: 'application/pdf' });
    await expect(resources.update(ritual.id, edit, file)).rejects.toBeInstanceOf(ForbiddenError);
    await expect(
      resources.update(ritual.id, { ...edit, chapterId: 'ch-2' }),
    ).rejects.toBeInstanceOf(ForbiddenError);
    expect((await resources.update(ritual.id, edit)).category).toBe('rituals');
    signInAs('sysadmin');
    expect((await resources.update(ritual.id, edit, file)).category).toBe('rituals');
  });

  it('a leadership resource is not found (not forbidden) for a member', async () => {
    signInAs('active_member');
    await expect(resources.get(R.leadershipOnly)).rejects.toBeInstanceOf(NotFoundError);
    await expect(resources.download(R.leadershipOnly)).rejects.toBeInstanceOf(NotFoundError);
    await expect(resources.update(R.leadershipOnly, input())).rejects.toBeInstanceOf(NotFoundError);
  });

  it('create and update accept a picked file and ignore it', async () => {
    signInAs('chapter_secretary');
    const file = new File(['%PDF-1.4'], 'autumn-rota.pdf', { type: 'application/pdf' });
    const created = await resources.create(input(), file);
    expect(created).toMatchObject({ fileName: 'autumn-rota.xlsx', fileSize: 18_432 });
    const updated = await resources.update(created.id, input({ version: '1.1' }), file);
    expect(updated).toMatchObject({ version: '1.1', fileName: 'autumn-rota.xlsx' });
  });
});
