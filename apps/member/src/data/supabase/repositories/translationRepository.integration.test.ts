/// <reference types="node" />
/**
 * M4a.10 integration test: translations against the local full stack
 * (`npm run test:integration -- translation`). The real adapter, signed in as the fixture personas.
 */
import { afterAll, describe, expect, it } from 'vitest';

import { ForbiddenError } from '@/data/errors';
import { idempotent } from '@/data/requestId';

import { closeSignIns, signInPersona } from '../testing/stackSignIn';

afterAll(() => closeSignIns());

const run = Date.now().toString(36);

describe('translations against the stack', () => {
  it('u-national-officer lists tasks with the page shape of the app', async () => {
    const officer = (await signInPersona('u-national-officer')).repositories;
    const page = await officer.translations.listTasks({ limit: 5, offset: 0 });
    expect(page.items.length).toBeLessThanOrEqual(5);
    expect(page.total).toBeGreaterThanOrEqual(page.items.length);
    const filtered = await officer.translations.listTasks({
      entityType: 'announcement',
      state: 'all',
    });
    expect(filtered.items.every((task) => task.entityType === 'announcement')).toBe(true);
  });

  it('u-admin edits a translation and u-national-officer reviews it', async () => {
    const admin = (await signInPersona('u-admin')).repositories;
    const page = await admin.translations.listTasks({ entityType: 'announcement', limit: 50 });
    const task = page.items.find((item) => item.locales.bg !== 'reviewed') ?? page.items[0];
    expect(task).toBeDefined();
    const saved = await idempotent(() =>
      admin.translations.updateTranslation({
        entityType: 'announcement',
        entityId: task!.entityId,
        locale: 'bg',
        fields: {
          title: `Заглавие ${run}`,
          summary: `Кратко ${run}`,
          body: `Текст на съобщението ${run}`,
        },
        state: 'needs_review',
      }),
    );
    expect(saved.entityId).toBe(task!.entityId);
    expect(saved.locales.bg).toBe('needs_review');

    const officer = (await signInPersona('u-national-officer')).repositories;
    const reviewed = await idempotent(() =>
      officer.translations.markReviewed({
        entityType: 'announcement',
        entityId: task!.entityId,
        locale: 'bg',
      }),
    );
    expect(reviewed.locales.bg).toBe('reviewed');
  });

  it('a member is refused the queue', async () => {
    const member = (await signInPersona('u-member')).repositories;
    expect(await member.translations.listTasks().catch((e: unknown) => e)).toBeInstanceOf(
      ForbiddenError,
    );
  });
});
