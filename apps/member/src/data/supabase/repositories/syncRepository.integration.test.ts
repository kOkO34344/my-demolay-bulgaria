/// <reference types="node" />
/**
 * M4a.10 integration test: the registry import against the local full stack
 * (`npm run test:integration -- sync`). The real adapter, signed in as the fixture personas:
 * `x-nat-officer` uploads, validates and discards but cannot apply; `u-admin` applies.
 */
import { createHash, randomInt } from 'node:crypto';

import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { ForbiddenError } from '@/data/errors';
import { idempotent } from '@/data/requestId';
import type { RegistryRowInput } from '@/domain';

import { closeSignIns, signInPersona } from '../testing/stackSignIn';

afterAll(() => closeSignIns());

// Only one import may be open at a time: close the one the fixtures (or an earlier run) left.
beforeAll(async () => {
  const admin = (await signInPersona('u-admin')).repositories;
  for (const job of await admin.sync.listJobs()) {
    if (job.status === 'staging' || job.status === 'validated') {
      await idempotent(() => admin.sync.discardImport(job.id));
    }
  }
});

const run = Date.now().toString(36);

/** Fictional registrants only; DeM IDs are unique per run so a repeat never clashes. */
function rows(count: number): RegistryRowInput[] {
  const salt = randomInt(100_000, 999_999);
  return Array.from({ length: count }, (_, i) => ({
    rowNo: i + 1,
    externalRef: `IT-${salt}-${i + 1}`,
    demId: `DEM-IT-${salt}${i}`,
    firstName: 'Test',
    lastName: `Person${i}`,
    birthDate: '2009-04-12',
    chapterCode: 'CH-01',
    positionCode: null,
    positionTitleEn: null,
    positionTitleBg: null,
    memberType: 'active',
    parentalConsentDate: null,
    registryStatus: 'active',
  }));
}

const sha = (text: string) => createHash('sha256').update(text).digest('hex');

describe('registry import against the stack', () => {
  it('x-nat-officer uploads, validates and discards, and cannot apply', async () => {
    const officer = (await signInPersona('x-nat-officer')).repositories;
    const data = rows(2);
    const importId = await idempotent(() =>
      officer.sync.createImport({ filename: `it-${run}.csv`, sha256: sha(run), rowCount: 2 }),
    );
    expect(await officer.sync.stageRows(importId, data)).toBe(2);
    const plan = await idempotent(() => officer.sync.validateImport(importId));
    expect(plan.planHash).toMatch(/^[0-9a-f]{64}$/);
    const refusal = await idempotent(() => officer.sync.applyImport(importId, plan.planHash)).catch(
      (e: unknown) => e,
    );
    expect(refusal).toBeInstanceOf(ForbiddenError);
    expect(await idempotent(() => officer.sync.discardImport(importId))).toBeUndefined();
    const job = await officer.sync.getJob(importId);
    expect(job.job.status).toBe('discarded');
  });

  it('u-admin runs the whole import: validate, apply, read the result and the status', async () => {
    const admin = (await signInPersona('u-admin')).repositories;
    const data = rows(3);
    const importId = await idempotent(() =>
      admin.sync.createImport({
        filename: `it-admin-${run}.csv`,
        sha256: sha(`a${run}`),
        rowCount: 3,
      }),
    );
    expect(await admin.sync.stageRows(importId, data)).toBe(3);
    const plan = await idempotent(() => admin.sync.validateImport(importId));
    expect(plan.planHash).toMatch(/^[0-9a-f]{64}$/);
    const exceptions = await admin.sync.listExceptions({ jobId: importId });
    expect(exceptions.length).toBe(plan.exceptionCount);

    const result = await idempotent(() => admin.sync.applyImport(importId, plan.planHash));
    expect(result.jobId).toBe(importId);
    const detail = await admin.sync.getJob(importId);
    expect(detail.job.status).toBe('applied');
    expect((await admin.sync.listJobs()).some((job) => job.id === importId)).toBe(true);
    expect((await admin.sync.getStatus()).importedMemberCount).toBeGreaterThan(0);
  });

  it('a member without integration access is refused', async () => {
    const member = (await signInPersona('u-member')).repositories;
    expect(await member.sync.getStatus().catch((e: unknown) => e)).toBeInstanceOf(ForbiddenError);
  });
});
