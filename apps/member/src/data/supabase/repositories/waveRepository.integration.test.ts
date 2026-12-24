/// <reference types="node" />
/**
 * M2d.9 integration test: rollout waves against the local full stack. `claim-send` is not served by
 * the local stack, so sending is covered by the Deno tests; preview, list and close run in SQL.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { ApiUnavailableError, ForbiddenError } from '@/data/errors';
import type { Repositories } from '@/data/repositories';
import { idempotent } from '@/data/requestId';

import { disposeAll, runId, seedPeople, signIn } from '../testing/peopleStack';

const RUN = runId();
let admin: Repositories;
let ids: string[] = [];

beforeAll(async () => {
  admin = await signIn('u-admin');
  ids = await seedPeople([
    { firstNameEn: 'Vesel', lastNameEn: `Vachev${RUN}` },
    { firstNameEn: 'Georgi', lastNameEn: `Geshev${RUN}`, email: null },
  ]);
  await idempotent(() => admin.people.setWave(ids, 3));
});
afterAll(() => disposeAll());

describe('waves', () => {
  it('lists the three waves with their people counts', async () => {
    const waves = await admin.waves.list();
    expect(waves.map((wave) => wave.wave)).toEqual([1, 2, 3]);
    expect(waves[2]?.people).toBeGreaterThanOrEqual(2);
  });

  it('previews a wave: who would be invited and who cannot be reached, counts only', async () => {
    const preview = await admin.waves.preview(3, { personIds: ids });
    expect(preview.inWave).toBeGreaterThanOrEqual(2);
    expect(preview.withoutEmail).toBeGreaterThanOrEqual(1);
    expect(JSON.stringify(preview)).not.toContain('example.org');
  });

  it('is sysadmin only: wave.manage', async () => {
    const chairman = await signIn('u-advisor');
    await expect(chairman.waves.list()).rejects.toBeInstanceOf(ForbiddenError);
    await expect(chairman.waves.preview(3, {})).rejects.toBeInstanceOf(ForbiddenError);
  });

  it('needs the claim-send function to send; none is served here', async () => {
    await expect(admin.waves.open(3, { confirm: true })).rejects.toBeInstanceOf(
      ApiUnavailableError,
    );
    await expect(idempotent(() => admin.waves.sendOne(ids[0] ?? ''))).rejects.toBeInstanceOf(
      ApiUnavailableError,
    );
  });
});
