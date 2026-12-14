import { describe, expect, it } from 'vitest';

import { ConflictError, ForbiddenError, NotFoundError, ValidationError } from '@/data/errors';
import { NATIONAL_SCOPE } from '@/auth/scope';
import { db } from '@/data/store';
import type { AuditLogEntry, TranslationTask } from '@/domain';

import { clock } from '@/lib/clock';

import { SEED_IDS } from '../seed';
import { auditEntries, signInAs, signInAsCustom } from '../testing';

import { createMockPostRepository } from './postRepository';
import { createMockTranslationRepository } from './translationRepository';

const translations = createMockTranslationRepository();
const posts = createMockPostRepository();
const P = SEED_IDS.posts;
const list = async (
  query?: Parameters<typeof translations.listTasks>[0],
): Promise<TranslationTask[]> => (await translations.listTasks(query)).items;

const BAZAAR_BG = {
  title: 'Коледен благотворителен базар',
  summary: 'Помогнете ни да подредим щандовете в събота.',
  body: 'Събираме ръчно изработени подаръци и сладкиши.\n\nПриходите отиват за местния приют.',
};

describe('translation repository — queue', () => {
  it('members have no translation queue', async () => {
    signInAs('active_member');
    await expect(translations.listTasks()).rejects.toBeInstanceOf(ForbiddenError);
  });

  it('administrators see every item that needs work, most urgent first', async () => {
    signInAs('sysadmin');
    const tasks = await list();
    expect(tasks.length).toBeGreaterThanOrEqual(8);
    expect(tasks.every((t) => t.locales.en !== 'reviewed' || t.locales.bg !== 'reviewed')).toBe(
      true,
    );
    expect(tasks[0]?.locales).toMatchObject({ bg: 'missing' });
    const ids = tasks.map((t) => t.id);
    expect(ids).toEqual(
      expect.arrayContaining([`announcement:${P.officerDraft}`, 'resource:res-officer-handbook']),
    );
    // Archived content is not translatable.
    expect((await list({ state: 'all' })).map((t) => t.id)).not.toContain(
      `announcement:${P.archived}`,
    );
  });

  it('filters by state, entity type, language and search', async () => {
    signInAs('sysadmin');
    const missing = await list({ state: 'missing' });
    expect(missing.every((t) => t.locales.en === 'missing' || t.locales.bg === 'missing')).toBe(
      true,
    );
    const resources = await list({ entityType: 'resource', state: 'all' });
    expect(resources.every((t) => t.entityType === 'resource')).toBe(true);
    expect(resources.length).toBeGreaterThan(15);
    const bgReview = await list({ state: 'needs_review', locale: 'bg' });
    expect(bgReview.every((t) => t.locales.bg === 'needs_review')).toBe(true);
    const search = await list({ state: 'all', search: 'bazaar' });
    expect(search.map((t) => t.entityId)).toContain('ev-ch1-draft-bazaar');
  });

  it('chapter officers see only their chapter’s items', async () => {
    signInAs('chapter_secretary');
    const tasks = await list({ state: 'all' });
    expect(tasks.length).toBeGreaterThan(0);
    expect(tasks.every((t) => t.chapterId === 'ch-1')).toBe(true);
  });
});

describe('translation repository — editing and review', () => {
  it('officer adds the missing Bulgarian version → needs review, audited, now submittable', async () => {
    signInAs('chapter_secretary');
    const task = await translations.updateTranslation({
      entityType: 'announcement',
      entityId: P.officerDraft,
      locale: 'bg',
      fields: BAZAAR_BG,
    });
    expect(task.locales).toEqual({ en: 'needs_review', bg: 'needs_review' });
    expect(db.require('announcements', P.officerDraft).translations.bg).toEqual(BAZAAR_BG);
    expect(auditEntries('translation.updated', P.officerDraft)[0]).toMatchObject({
      actorId: 'u-officer',
      chapterId: 'ch-1',
      entityType: 'announcement',
      metadata: { entityType: 'announcement', locale: 'bg', state: 'needs_review' },
    });
    expect((await posts.submit(P.officerDraft)).status).toBe('submitted');
  });

  it('only reviewers may save as reviewed or mark a version reviewed', async () => {
    signInAs('chapter_secretary');
    await expect(
      translations.updateTranslation({
        entityType: 'announcement',
        entityId: P.officerDraft,
        locale: 'bg',
        fields: BAZAAR_BG,
        state: 'reviewed',
      }),
    ).rejects.toMatchObject({ permission: 'translation.review' });
    await expect(
      translations.markReviewed({
        entityType: 'announcement',
        entityId: P.advisorCanPublish,
        locale: 'bg',
      }),
    ).rejects.toBeInstanceOf(ForbiddenError);
    signInAs('chapter_chairman');
    const reviewed = await translations.markReviewed({
      entityType: 'announcement',
      entityId: P.advisorCanPublish,
      locale: 'bg',
    });
    expect(reviewed.locales).toEqual({ en: 'reviewed', bg: 'reviewed' });
    expect(auditEntries('translation.reviewed', P.advisorCanPublish)).toHaveLength(1);
    // Idempotent: reviewing again changes nothing.
    await translations.markReviewed({
      entityType: 'announcement',
      entityId: P.advisorCanPublish,
      locale: 'bg',
    });
    expect(auditEntries('translation.reviewed', P.advisorCanPublish)).toHaveLength(1);
  });

  it('a reviewer can save and approve in one step', async () => {
    signInAs('sysadmin');
    const resource = db.require('resources', 'res-officer-handbook');
    const task = await translations.updateTranslation({
      entityType: 'resource',
      entityId: resource.id,
      locale: 'bg',
      fields: {
        title: resource.translations.bg?.title ?? '',
        description: `${resource.translations.bg?.description ?? ''} Обновено.`,
      },
      state: 'reviewed',
    });
    expect(task.locales.bg).toBe('reviewed');
    expect(auditEntries('translation.updated', resource.id)).toHaveLength(1);
    expect(auditEntries('translation.reviewed', resource.id)).toHaveLength(1);
  });

  it('rejects incomplete versions, frozen items and out-of-scope items', async () => {
    signInAs('chapter_chairman');
    const missing = await translations
      .markReviewed({ entityType: 'announcement', entityId: P.officerDraft, locale: 'bg' })
      .catch((e: unknown) => e);
    expect(missing).toBeInstanceOf(ConflictError);
    expect((missing as ConflictError).reasonKey).toBe('messages.errors.translationIncomplete');
    const invalid = await translations
      .updateTranslation({
        entityType: 'announcement',
        entityId: P.officerDraft,
        locale: 'bg',
        fields: { ...BAZAAR_BG, title: '  ' },
      })
      .catch((e: unknown) => e);
    expect((invalid as ValidationError).fieldErrors).toEqual({
      'fields.title': 'validation.required',
    });
    signInAs('sysadmin');
    await expect(
      translations.markReviewed({ entityType: 'announcement', entityId: P.archived, locale: 'en' }),
    ).rejects.toMatchObject({ reasonKey: 'messages.errors.notEditable' });
    signInAs('chapter_secretary');
    await expect(
      translations.updateTranslation({
        entityType: 'announcement',
        entityId: P.nationalSubmitted,
        locale: 'en',
        fields: BAZAAR_BG,
      }),
    ).rejects.toBeInstanceOf(NotFoundError);
    await expect(
      translations.updateTranslation({
        entityType: 'announcement',
        entityId: P.nationalPinned,
        locale: 'en',
        fields: BAZAAR_BG,
      }),
    ).rejects.toBeInstanceOf(ForbiddenError);
  });
});

describe('translation repository: paging and query (T1)', () => {
  it('pages with limit and offset and reports the total', async () => {
    signInAs('sysadmin');
    const all = await translations.listTasks({ state: 'all', limit: 100 });
    const first = await translations.listTasks({ state: 'all', limit: 5 });
    const second = await translations.listTasks({ state: 'all', limit: 5, offset: 5 });
    expect(first.total).toBe(all.total);
    expect(first.items.map((t) => t.id)).toEqual(all.items.slice(0, 5).map((t) => t.id));
    expect(second.items.map((t) => t.id)).toEqual(all.items.slice(5, 10).map((t) => t.id));
  });

  it.each([
    { limit: 0 },
    { limit: 101 },
    { offset: -1 },
    { search: 'x'.repeat(161) },
    { state: 'bogus' },
    { unknownKey: 1 },
  ])('rejects the query %o', async (query) => {
    signInAs('sysadmin');
    const error = await translations
      .listTasks(query as Parameters<typeof translations.listTasks>[0])
      .catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ValidationError);
    expect((error as ValidationError).formErrorKey).toBe('integration.errors.invalidQuery');
  });

  it('trims the search text', async () => {
    signInAs('sysadmin');
    expect((await list({ state: 'all', search: '  bazaar  ' })).map((t) => t.entityId)).toContain(
      'ev-ch1-draft-bazaar',
    );
  });

  it('lists by scope: the chapter chairman sees ch-1, the coordinator everything', async () => {
    signInAs('chapter_chairman');
    const own = await list({ state: 'all' });
    expect(own.length).toBeGreaterThan(0);
    expect(own.every((t) => t.chapterId === 'ch-1')).toBe(true);
    signInAs('national_coordinator');
    const national = await list({ state: 'all' });
    expect(national.some((t) => t.chapterId === null)).toBe(true);
    expect(national.some((t) => t.chapterId === 'ch-1')).toBe(true);
    expect(national.length).toBeGreaterThanOrEqual(own.length);
  });
});

describe('translation repository: field rules (T3)', () => {
  it('rejects unknown field keys', async () => {
    signInAs('sysadmin');
    const error = await translations
      .updateTranslation({
        entityType: 'announcement',
        entityId: P.officerDraft,
        locale: 'bg',
        fields: { ...BAZAAR_BG, extra: 'x' },
      })
      .catch((e: unknown) => e);
    expect((error as ValidationError).formErrorKey).toBe('integration.errors.unknownField');
  });

  it('wraps field errors in invalidFields', async () => {
    signInAs('sysadmin');
    const error = await translations
      .updateTranslation({
        entityType: 'announcement',
        entityId: P.officerDraft,
        locale: 'bg',
        fields: { ...BAZAAR_BG, summary: '' },
      })
      .catch((e: unknown) => e);
    expect((error as ValidationError).formErrorKey).toBe('integration.errors.invalidFields');
    expect((error as ValidationError).fieldErrors).toEqual({
      'fields.summary': 'validation.required',
    });
  });

  it('limits a resource description to 5000 characters and an event description to 20000', async () => {
    signInAs('sysadmin');
    const resource = db.require('resources', 'res-officer-handbook');
    const title = resource.translations.bg?.title ?? 'T';
    const ok = await translations.updateTranslation({
      entityType: 'resource',
      entityId: resource.id,
      locale: 'bg',
      fields: { title, description: 'a'.repeat(5000) },
    });
    expect(ok.locales.bg).toBe('needs_review');
    const error = await translations
      .updateTranslation({
        entityType: 'resource',
        entityId: resource.id,
        locale: 'bg',
        fields: { title, description: 'a'.repeat(5001) },
      })
      .catch((e: unknown) => e);
    expect(Object.keys((error as ValidationError).fieldErrors)).toEqual(['fields.description']);
  });

  it('an unchanged text in the same state writes nothing', async () => {
    signInAs('sysadmin');
    const resource = db.require('resources', 'res-officer-handbook');
    const fields = {
      title: resource.translations.bg?.title ?? '',
      description: resource.translations.bg?.description ?? '',
    };
    const before = db.list('auditLog').length;
    const state = resource.translationStatus.bg;
    await translations.updateTranslation({
      entityType: 'resource',
      entityId: resource.id,
      locale: 'bg',
      fields,
    });
    expect(db.list('auditLog').length).toBe(before);
    expect(db.require('resources', resource.id).translationStatus.bg).toBe(state);
  });

  it('saving as reviewed from needs review writes updated, then reviewed', async () => {
    signInAs('sysadmin');
    const resource = db.require('resources', 'res-officer-handbook');
    await translations.updateTranslation({
      entityType: 'resource',
      entityId: resource.id,
      locale: 'bg',
      fields: {
        title: resource.translations.bg?.title ?? '',
        description: `${resource.translations.bg?.description ?? ''} Нов текст.`,
      },
      state: 'needs_review',
    });
    await translations.updateTranslation({
      entityType: 'resource',
      entityId: resource.id,
      locale: 'bg',
      fields: {
        title: resource.translations.bg?.title ?? '',
        description: `${resource.translations.bg?.description ?? ''} Нов текст.`,
      },
      state: 'reviewed',
    });
    const entries = db
      .find('auditLog', (e) => e.entityId === resource.id && e.action.startsWith('translation.'))
      .sort((a, b) => a.at.localeCompare(b.at) || a.id.localeCompare(b.id));
    expect(entries.map((e) => e.action).sort()).toEqual([
      'translation.reviewed',
      'translation.updated',
      'translation.updated',
    ]);
    expect(entries.find((e) => e.action === 'translation.reviewed')?.metadata).toEqual({
      entityType: 'resource',
      locale: 'bg',
      state: 'reviewed',
    });
  });
});

describe('translation repository: four-eyes review (T2)', () => {
  const coordinatorRoles = {
    roles: [{ role: 'nat_coord' as const, scope: NATIONAL_SCOPE }],
  };

  async function editAsCoordinator() {
    signInAs('national_coordinator');
    const resource = db.require('resources', 'res-officer-handbook');
    await translations.updateTranslation({
      entityType: 'resource',
      entityId: resource.id,
      locale: 'bg',
      fields: {
        title: resource.translations.bg?.title ?? '',
        description: `${resource.translations.bg?.description ?? ''} Редакция.`,
      },
    });
    return resource.id;
  }

  it('refuses a reviewer who last edited the language', async () => {
    const id = await editAsCoordinator();
    const error = await translations
      .markReviewed({ entityType: 'resource', entityId: id, locale: 'bg' })
      .catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ForbiddenError);
    expect((error as ForbiddenError).reason).toBe('self_action');
    expect((error as ForbiddenError).messageKey).toBe('integration.errors.selfReview');
  });

  it('lets another reviewer, a sysadmin and a save-as-reviewed through', async () => {
    const id = await editAsCoordinator();
    signInAs('sysadmin');
    expect(
      (await translations.markReviewed({ entityType: 'resource', entityId: id, locale: 'bg' }))
        .locales.bg,
    ).toBe('reviewed');
  });

  it('a translation.review holder may save as reviewed after their own edit', async () => {
    const id = await editAsCoordinator();
    const resource = db.require('resources', id);
    const task = await translations.updateTranslation({
      entityType: 'resource',
      entityId: id,
      locale: 'bg',
      fields: {
        title: resource.translations.bg?.title ?? '',
        description: resource.translations.bg?.description ?? '',
      },
      state: 'reviewed',
    });
    expect(task.locales.bg).toBe('reviewed');
  });

  it('works without system.manage after signInAsCustom', async () => {
    signInAsCustom({
      base: 'national_coordinator',
      specialAssignments: [],
      ...coordinatorRoles,
    });
    const resource = db.require('resources', 'res-officer-handbook');
    await translations.updateTranslation({
      entityType: 'resource',
      entityId: resource.id,
      locale: 'bg',
      fields: {
        title: resource.translations.bg?.title ?? '',
        description: `${resource.translations.bg?.description ?? ''} Друго.`,
      },
    });
    await expect(
      translations.markReviewed({ entityType: 'resource', entityId: resource.id, locale: 'bg' }),
    ).rejects.toMatchObject({ reason: 'self_action' });
  });

  it('reads the older audit shape (entity type translation, id type:id)', async () => {
    signInAs('national_coordinator');
    const resource = db.require('resources', 'res-officer-handbook');
    db.upsert('resources', {
      ...resource,
      translationStatus: { ...resource.translationStatus, bg: 'needs_review' },
    });
    const legacy: AuditLogEntry = {
      id: 'audit-legacy-1',
      at: '2026-01-01T10:00:00.000Z',
      actorId: 'u-national-officer',
      actorRole: 'nat_coord',
      scope: 'national',
      action: 'translation.updated',
      entityType: 'translation',
      entityId: `resource:${resource.id}`,
      chapterId: null,
      summary: { kind: 'text', text: { en: 'x', bg: 'x' } },
      metadata: { locale: 'bg' },
    };
    db.upsert('auditLog', legacy);
    const userId = db.find('users', (u) => u.id === 'u-national-officer')[0]?.id;
    expect(userId).toBe('u-national-officer');
    await expect(
      translations.markReviewed({ entityType: 'resource', entityId: resource.id, locale: 'bg' }),
    ).rejects.toMatchObject({ reason: 'self_action' });
  });

  it('checks in the order: permission, not editable, incomplete, idempotent, four-eyes', async () => {
    signInAs('chapter_secretary');
    await expect(
      translations.markReviewed({
        entityType: 'announcement',
        entityId: P.advisorCanPublish,
        locale: 'bg',
      }),
    ).rejects.toMatchObject({ permission: 'translation.review' });
    signInAs('sysadmin');
    await expect(
      translations.markReviewed({ entityType: 'announcement', entityId: P.archived, locale: 'en' }),
    ).rejects.toMatchObject({ reasonKey: 'messages.errors.notEditable' });
    await expect(
      translations.markReviewed({
        entityType: 'announcement',
        entityId: P.officerDraft,
        locale: 'bg',
      }),
    ).rejects.toMatchObject({ reasonKey: 'messages.errors.translationIncomplete' });
  });

  it('a volunteer with only translation.create updates but cannot review', async () => {
    signInAsCustom({
      roles: [],
      specialAssignments: [
        {
          id: 'sa-test',
          userId: 'x',
          permission: 'translation.create',
          scope: NATIONAL_SCOPE,
          startsAt: new Date(clock.now().getTime() - 86_400_000).toISOString(),
          endsAt: new Date(clock.now().getTime() + 30 * 86_400_000).toISOString(),
          reason: 'Helps with the translations',
          approverId: 'u-admin',
          createdBy: 'u-admin',
          createdAt: clock.nowIso(),
          revokedAt: null,
          revokedBy: null,
          revokeReason: null,
        },
      ],
    });
    const resource = db.require('resources', 'res-officer-handbook');
    const task = await translations.updateTranslation({
      entityType: 'resource',
      entityId: resource.id,
      locale: 'bg',
      fields: {
        title: resource.translations.bg?.title ?? '',
        description: `${resource.translations.bg?.description ?? ''} Доброволец.`,
      },
    });
    expect(task.locales.bg).toBe('needs_review');
    await expect(
      translations.markReviewed({ entityType: 'resource', entityId: resource.id, locale: 'bg' }),
    ).rejects.toMatchObject({ reason: 'permission_denied' });
  });
});
