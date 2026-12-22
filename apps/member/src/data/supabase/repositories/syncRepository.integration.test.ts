/// <reference types="node" />
/**
 * M4a.10 integration test: the registry import against the local full stack
 * (`npm run test:integration -- sync`). The file is the fictional e2e fixture; the browser pipeline
 * (`checkRegistryFile`) reads it exactly as the screen does. Only one import may be open, so the
 * tests run in order and leave none open.
 */
import { readFileSync } from 'node:fs';
import path from 'node:path';

import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { ConflictError, ForbiddenError } from '@/data/errors';
import type { Repositories } from '@/data/repositories';
import { idempotent } from '@/data/requestId';
import { checkRegistryFile } from '@/features/sync/lib/registryFile';
import { e2eCredentials, personaTable, stackEnv } from '@/test/stack/env';

import { createSupabaseClient, createSwitchableStorage } from '../client';
import { createSupabaseRepositories } from '../index';
import type { SupabaseDeps } from '../rpc';
import { createUrlSigner } from '../storage';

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
  await deps.client.rpc('onboarding_skip');
  return repositories;
}

afterAll(() => {
  for (const deps of open) deps.signer.dispose();
});

const FIXTURE = path.resolve(import.meta.dirname, '../../../../e2e-db/fixtures/registry.csv');

async function fixtureFile() {
  const text = readFileSync(FIXTURE, 'utf8');
  return checkRegistryFile(new File([text], 'registry.csv', { type: 'text/csv' }));
}

/** Closes whatever import an earlier run left open. */
async function discardOpenImports(sync: Repositories['sync']): Promise<void> {
  for (const job of await sync.listJobs()) {
    if (job.status === 'staging' || job.status === 'validated') {
      await idempotent(() => sync.discardImport(job.id));
    }
  }
}

describe('registry import against the stack', () => {
  let admin: Repositories;
  let secretary: Repositories;

  beforeAll(async () => {
    admin = await signIn('u-admin');
    secretary = await signIn('x-nat-officer');
    await discardOpenImports(admin.sync);
  });

  it('the file reads without problems and carries no contact columns', async () => {
    const check = await fixtureFile();
    expect(check.problems).toEqual([]);
    expect(check.contactColumns).toEqual([]);
    expect(check.rows).toHaveLength(4);
  });

  it('the National Secretary uploads and validates (a system administrator is told), cannot apply, and discards', async () => {
    const check = await fixtureFile();
    const before = (await admin.notifications.list({ limit: 200 })).length;
    const importId = await idempotent(() =>
      secretary.sync.createImport({
        filename: check.filename,
        sha256: check.sha256,
        rowCount: check.rows.length,
      }),
    );
    // A second import while this one is open is refused.
    await expect(
      idempotent(() =>
        admin.sync.createImport({
          filename: 'again.csv',
          sha256: 'b'.repeat(64),
          rowCount: 1,
        }),
      ),
    ).rejects.toBeInstanceOf(ConflictError);

    expect(await secretary.sync.stageRows(importId, check.rows)).toBe(check.rows.length);
    const plan = await idempotent(() => secretary.sync.validateImport(importId));
    expect(plan.planHash).toMatch(/^[0-9a-f]{64}$/);
    expect(plan.exceptionCount).toBeGreaterThanOrEqual(2);

    const after = await admin.notifications.list({ limit: 200 });
    expect(after.length).toBeGreaterThan(before);

    const error = await idempotent(() => secretary.sync.applyImport(importId, plan.planHash)).catch(
      (e: unknown) => e,
    );
    expect(error).toBeInstanceOf(ForbiddenError);

    await idempotent(() => secretary.sync.discardImport(importId));
    const detail = await secretary.sync.getJob(importId);
    expect(detail.job.status).toBe('discarded');
  });

  it('u-admin runs the whole import, resolves an exception and ignores another', async () => {
    const check = await fixtureFile();
    const importId = await idempotent(() =>
      admin.sync.createImport({
        filename: check.filename,
        sha256: check.sha256,
        rowCount: check.rows.length,
      }),
    );
    await admin.sync.stageRows(importId, check.rows);
    const plan = await idempotent(() => admin.sync.validateImport(importId));
    expect(plan.counts.imported + plan.counts.updated + plan.counts.unchanged).toBeGreaterThan(0);

    const applied = await idempotent(() => admin.sync.applyImport(importId, plan.planHash));
    expect(applied.jobId).toBe(importId);
    expect(applied.errors).toEqual([]);

    const detail = await admin.sync.getJob(importId);
    expect(detail.job).toMatchObject({ status: 'applied', rowCount: check.rows.length });
    expect(detail.result?.jobId).toBe(importId);
    expect(detail.exceptions.length).toBe(plan.exceptionCount);

    const ofJob = await admin.sync.listExceptions({ jobId: importId, status: 'open' });
    expect(ofJob.length).toBe(plan.exceptionCount);
    for (const e of ofJob) expect(e.jobId).toBe(importId);

    const [first, second] = ofJob;
    const resolved = await idempotent(() =>
      admin.sync.resolveException(first!.id, { action: 'manual', note: 'Checked by phone.' }),
    );
    expect(resolved).toMatchObject({ status: 'resolved' });
    const ignored = await idempotent(() => admin.sync.ignoreException(second!.id, 'Not relevant.'));
    expect(ignored).toMatchObject({ status: 'ignored' });

    const status = await admin.sync.getStatus();
    expect(status.lastImportStatus).toBe('applied');
    const jobs = await admin.sync.listJobs();
    expect(jobs[0]?.id).toBe(importId);
    // Nothing from the file is in the audit rows.
    const audit = await admin.audit.list({ action: 'sync.applied', pageSize: 5 });
    expect(JSON.stringify(audit.items)).not.toMatch(/Aleksandar|Todorov|2007-01-15/);
  });

  it('a plain member and the National Coordinator are refused', async () => {
    const member = await signIn('u-member');
    await expect(member.sync.getStatus()).rejects.toBeInstanceOf(ForbiddenError);
    const coordinator = await signIn('u-national-officer');
    await expect(coordinator.sync.listJobs()).rejects.toBeInstanceOf(ForbiddenError);
  });
});
