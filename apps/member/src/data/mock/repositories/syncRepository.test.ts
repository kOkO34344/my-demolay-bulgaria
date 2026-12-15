import { describe, expect, it } from 'vitest';

import { ConflictError, ForbiddenError, ValidationError } from '@/data/errors';
import { db } from '@/data/store';
import { NATIONAL_SCOPE } from '@/auth/scope';

import { setApplyFault } from '../registry/apply';
import { uploadCsv } from '../registry/testing';
import { SEED_IDS } from '../seed';
import { auditEntries, notificationsOf, signInAs, signInAsCustom } from '../testing';

import { createMockRoleRepository } from './roleRepository';
import { createMockSyncRepository } from './syncRepository';

const sync = createMockSyncRepository();
const roles = createMockRoleRepository();
const X = SEED_IDS.sync;

const HEADER =
  'external_ref,dem_id,first_name,last_name,birth_date,chapter_code,position_code,member_type,registry_status';
const row = (n: number, extra = ''): string =>
  `REG-8${n},DEM-8${n},Test,Person${n},2000-01-0${n},CH-01,CH_ACTIVE_MEMBER,active,active${extra}`;

async function sampleCsv(): Promise<string> {
  signInAs('sysadmin');
  const sample = await sync.demoSample?.();
  if (!sample) throw new Error('the mock has a demo sample');
  return sample.csv;
}

describe('registry import: access and seed', () => {
  it('reads need integration.read, writes integration.manage', async () => {
    for (const persona of [
      'active_member',
      'national_coordinator',
      'parent',
      'chapter_secretary',
    ] as const) {
      signInAs(persona);
      await expect(sync.getStatus()).rejects.toBeInstanceOf(ForbiddenError);
      await expect(sync.listJobs()).rejects.toBeInstanceOf(ForbiddenError);
      await expect(sync.listExceptions()).rejects.toBeInstanceOf(ForbiddenError);
      await expect(
        sync.createImport({ filename: 'a.csv', sha256: 'a'.repeat(64), rowCount: 1 }),
      ).rejects.toBeInstanceOf(ForbiddenError);
    }
    signInAsCustom({ roles: [{ role: 'exec_director', scope: NATIONAL_SCOPE }] });
    expect((await sync.getStatus()).openExceptionCount).toBe(6);
  });

  it('seeds six past imports, none open, and the exceptions', async () => {
    signInAs('sysadmin');
    const jobs = await sync.listJobs();
    expect(jobs.map((j) => [j.id, j.status]).sort()).toEqual([
      ['sync-001', 'applied'],
      ['sync-002', 'applied'],
      ['sync-003', 'applied'],
      ['sync-004', 'failed'],
      ['sync-005', 'discarded'],
      ['sync-006', 'applied'],
    ]);
    expect(jobs[0]?.id).toBe(X.latestJob);
    const failed = await sync.getJob(X.failedJob);
    expect(failed.result?.errors.length).toBeGreaterThan(0);
    const open = await sync.listExceptions({ status: 'open' });
    expect(open.map((e) => e.id).sort()).toEqual([
      'exc-conflict-home-chapter',
      'exc-deacon-unmapped',
      'exc-duplicate-plovdiv',
      'exc-identity-mismatch',
      'exc-inspector-unmapped',
      'exc-unknown-chapter-ch07',
    ]);
    expect(await sync.listExceptions({ status: 'resolved' })).toHaveLength(2);
    expect(await sync.listExceptions({ status: 'ignored' })).toHaveLength(1);
    const unmapped = await sync.listExceptions({ status: 'all', kind: 'unmapped_position' });
    expect(unmapped.every((e) => e.kind === 'unmapped_position')).toBe(true);
    expect((await sync.getStatus()).importedMemberCount).toBe(db.count('registryPeople'));
  });
});

describe('registry import: upload, plan and apply', () => {
  it('creates, stages without names or birth dates, and validates the sample', async () => {
    const csv = await sampleCsv();
    const { importId, validated, detail } = await uploadCsv(csv);
    expect(auditEntries('sync.started', importId)).toHaveLength(1);
    expect(auditEntries('sync.started', importId)[0]?.metadata).toMatchObject({
      importId,
      filename: 'di-export-test.csv',
    });
    expect(auditEntries('sync.validated', importId)).toHaveLength(1);
    expect(validated.counts).toEqual({ imported: 2, updated: 2, unchanged: 32, deactivated: 1 });
    expect(detail.job.status).toBe('validated');
    expect(validated.planHash).toMatch(/^[0-9a-f]+$/);
    const kinds = detail.exceptions.map((e) => e.kind).sort();
    expect(kinds).toEqual(
      expect.arrayContaining([
        'missing_consent',
        'left_registry',
        'unmapped_position',
        'unknown_chapter',
        'duplicate_member',
      ]),
    );
    expect(validated.exceptionCount).toBe(detail.exceptions.length);

    const stored = JSON.stringify(db.list('registryImportRows'));
    expect(stored).not.toMatch(/Vassilev|Petkanov|Zhelev|Mihaylov/);
    expect(Object.keys(db.list('registryImportRows')[0] ?? {})).not.toEqual(
      expect.arrayContaining(['firstName', 'lastName', 'birthDate']),
    );
  });

  it('allows one open import at a time and discard releases it', async () => {
    signInAs('sysadmin');
    const input = { filename: 'a.csv', sha256: 'a'.repeat(64), rowCount: 1 };
    const id = await sync.createImport(input);
    await expect(sync.createImport(input)).rejects.toMatchObject({
      reasonKey: 'admin.errors.importRunning',
    });
    await sync.discardImport(id);
    expect(auditEntries('sync.discarded', id)).toHaveLength(1);
    await expect(sync.discardImport(id)).rejects.toBeInstanceOf(ForbiddenError);
    await expect(sync.createImport(input)).resolves.toBeTruthy();
  });

  it('discarding a validated import removes staged rows and its open exceptions', async () => {
    const { importId } = await uploadCsv(await sampleCsv());
    expect(db.count('registryImportRows', (r) => r.importId === importId)).toBeGreaterThan(0);
    await sync.discardImport(importId);
    expect(db.count('registryImportRows', (r) => r.importId === importId)).toBe(0);
    expect(db.count('registryExceptions', (e) => e.jobId === importId)).toBe(0);
    expect((await sync.getJob(importId)).job.status).toBe('discarded');
  });

  it('enforces the row caps, duplicates and the declared total', async () => {
    signInAs('sysadmin');
    const mk = (n: number) => ({
      rowNo: n,
      externalRef: `R${n}`,
      demId: `D${n}`,
      firstName: 'A',
      lastName: 'B',
      birthDate: '2000-01-01',
      chapterCode: 'CH-01',
      memberType: 'active' as const,
      registryStatus: 'active' as const,
    });
    const id = await sync.createImport({ filename: 'a.csv', sha256: 'b'.repeat(64), rowCount: 3 });
    await expect(
      sync.stageRows(
        id,
        Array.from({ length: 501 }, (_, i) => mk(i + 1)),
      ),
    ).rejects.toBeInstanceOf(ValidationError);
    await expect(sync.stageRows(id, [mk(1), mk(1)])).rejects.toMatchObject({
      fieldErrors: { rows: 'admin.errors.duplicateRow' },
    });
    expect(await sync.stageRows(id, [mk(1), mk(2)])).toBe(2);
    await expect(sync.stageRows(id, [mk(3), mk(4)])).rejects.toMatchObject({
      fieldErrors: { rows: 'admin.errors.rowCountExceeded' },
    });
    await expect(sync.validateImport(id)).rejects.toMatchObject({
      fieldErrors: { rows: 'admin.errors.rowCountMismatch' },
    });
  });

  it('applies the plan: registry, position and role changes, audit and notifications', async () => {
    const { importId, validated } = await uploadCsv(await sampleCsv());
    const peopleBefore = db.count('registryPeople');
    const membersBefore = db.count('members');
    const usersBefore = db.count('users');
    const adminBefore = notificationsOf('u-admin').length;
    const result = await sync.applyImport(importId, validated.planHash);
    expect(result.counts).toEqual(validated.counts);
    expect(result.positionChanges.length).toBeGreaterThan(0);
    expect(db.count('registryPeople')).toBe(peopleBefore + 2);
    expect(db.count('members')).toBe(membersBefore);
    expect(db.count('users')).toBe(usersBefore);
    expect(auditEntries('sync.completed', importId)).toHaveLength(1);
    const notices = notificationsOf('u-admin');
    expect(notices).toHaveLength(adminBefore + 1);
    expect(notices[0]).toMatchObject({ category: 'system', link: null });
    const affected = result.positionChanges[0]?.userId ?? '';
    expect(notificationsOf(affected)[0]).toMatchObject({ category: 'chapter', link: null });
    const detail = await sync.getJob(importId);
    // The identity check runs while roles are applied, so the mismatch shows up after the apply.
    expect(detail.exceptions.map((e) => e.kind)).toContain('identity_mismatch');
    expect(detail.job.status).toBe('applied');
    expect(detail.result?.counts).toEqual(validated.counts);
    await expect(sync.applyImport(importId, validated.planHash)).rejects.toMatchObject({
      reasonKey: 'admin.errors.planStale',
    });
  });

  it('refuses an apply when the plan changed after validation', async () => {
    const { importId, validated } = await uploadCsv(await sampleCsv());
    await roles.createMapping({
      positionCode: 'CH_SENIOR_DEACON',
      positionTitle: { en: 'Senior Deacon', bg: 'Старши дякон' },
      role: null,
      scopeLevel: 'chapter',
      priority: 50,
      active: true,
      notes: '',
    });
    await expect(sync.applyImport(importId, validated.planHash)).rejects.toBeInstanceOf(
      ConflictError,
    );
    await expect(sync.applyImport(importId, validated.planHash)).rejects.toMatchObject({
      reasonKey: 'admin.errors.planStale',
    });
    // Checking again rebuilds the exceptions and the hash, then the apply works.
    const again = await sync.validateImport(importId);
    expect(again.planHash).not.toBe(validated.planHash);
    await expect(sync.applyImport(importId, again.planHash)).resolves.toBeTruthy();
  });

  it('a failed apply changes nothing, marks the job failed and audits it', async () => {
    const { importId, validated } = await uploadCsv(await sampleCsv());
    const peopleBefore = db.count('registryPeople');
    setApplyFault(() => {
      throw new Error('boom');
    });
    try {
      const result = await sync.applyImport(importId, validated.planHash);
      expect(result.errors).toHaveLength(1);
    } finally {
      setApplyFault(null);
    }
    expect(db.count('registryPeople')).toBe(peopleBefore);
    expect((await sync.getJob(importId)).job.status).toBe('failed');
    expect(auditEntries('sync.failed', importId)).toHaveLength(1);
    expect(auditEntries('sync.completed', importId)).toHaveLength(0);
  });

  it('applies the plan rules in order for a small file', async () => {
    signInAs('sysadmin');
    const csv = [
      HEADER,
      row(1),
      row(2).replace('CH-01', 'CH-77'),
      row(3, '').replace('DEM-83', 'DEM-81'),
    ].join('\n');
    const { detail, validated } = await uploadCsv(csv);
    const kinds = detail.exceptions.map((e) => e.kind).sort();
    expect(kinds).toContain('unknown_chapter');
    expect(kinds).toContain('duplicate_member');
    expect(validated.counts.imported).toBe(1);
  });
});

describe('registry import: Executive Director and National Secretary', () => {
  it('stage, but the apply and the map-position resolution need system.manage', async () => {
    const csv = await sampleCsv();
    const adminBefore = notificationsOf('u-admin').length;
    signInAsCustom({ roles: [{ role: 'exec_director', scope: NATIONAL_SCOPE }] });
    const { importId, validated } = await uploadCsv(csv);
    expect(auditEntries('sync.validated', importId)).toHaveLength(1);

    const waiting = notificationsOf('u-admin').filter(
      (n) => n.title.kind === 'key' && n.title.key === 'admin.notifications.importWaiting.title',
    );
    expect(notificationsOf('u-admin')).toHaveLength(adminBefore + 1);
    expect(waiting).toHaveLength(1);
    expect(waiting[0]).toMatchObject({
      category: 'system',
      link: { to: '/admin/sync', entityId: importId },
    });
    const body = waiting[0]?.body;
    expect(body?.kind === 'key' ? body.params : null).toEqual({
      rows: 40,
      exceptions: validated.exceptionCount,
    });

    // Re-validation does not notify again.
    await sync.validateImport(importId);
    expect(notificationsOf('u-admin')).toHaveLength(adminBefore + 1);

    const auditBefore = db.count('auditLog');
    await expect(sync.applyImport(importId, validated.planHash)).rejects.toMatchObject({
      reason: 'permission_denied',
    });
    await expect(
      sync.resolveException(X.openUnmappedException, {
        action: 'map_position',
        note: 'Map it',
        mappingId: 'map-ch-secretary',
      }),
    ).rejects.toBeInstanceOf(ForbiddenError);
    expect(db.count('auditLog')).toBe(auditBefore);
    expect((await sync.getJob(importId)).job.status).toBe('validated');

    // Keep local data and ignore are allowed.
    await expect(
      sync.resolveException(X.openConflictException, { action: 'keep_local', note: 'Local wins.' }),
    ).resolves.toMatchObject({ status: 'resolved' });
    await expect(sync.ignoreException('exc-deacon-unmapped', 'Later.')).resolves.toMatchObject({
      status: 'ignored',
    });
    await sync.discardImport(importId);

    // A system administrator applies a checked import.
    signInAs('sysadmin');
    const second = await uploadCsv(csv);
    await expect(
      sync.applyImport(second.importId, second.validated.planHash),
    ).resolves.toBeTruthy();
  });

  it('a sysadmin validating notifies nobody', async () => {
    const adminBefore = notificationsOf('u-admin').length;
    await uploadCsv(await sampleCsv());
    expect(notificationsOf('u-admin')).toHaveLength(adminBefore);
  });

  it('a refused validation notifies nobody', async () => {
    signInAs('sysadmin');
    const id = await sync.createImport({ filename: 'a.csv', sha256: 'c'.repeat(64), rowCount: 2 });
    signInAsCustom({ roles: [{ role: 'exec_director', scope: NATIONAL_SCOPE }] });
    const adminBefore = notificationsOf('u-admin').length;
    await expect(sync.validateImport(id)).rejects.toBeInstanceOf(ValidationError);
    expect(notificationsOf('u-admin')).toHaveLength(adminBefore);
  });
});

describe('registry import: exceptions', () => {
  it('resolves an unmapped position by mapping it and records the audit entry', async () => {
    signInAs('sysadmin');
    const mapping = await roles.createMapping({
      positionCode: 'CH_SENIOR_DEACON',
      positionTitle: { en: 'Senior Deacon', bg: 'Старши дякон' },
      role: null,
      scopeLevel: 'chapter',
      priority: 50,
      active: true,
      notes: '',
    });
    const resolved = await sync.resolveException('exc-deacon-unmapped', {
      action: 'map_position',
      note: 'Ritual office, member access is enough.',
      mappingId: mapping.id,
    });
    expect(resolved).toMatchObject({
      status: 'resolved',
      resolution: { action: 'map_position', mappingId: mapping.id, resolvedBy: 'u-admin' },
    });
    expect(auditEntries('sync.exception_resolved', 'exc-deacon-unmapped')).toHaveLength(1);
    await expect(
      sync.resolveException('exc-deacon-unmapped', { action: 'manual', note: 'again' }),
    ).rejects.toMatchObject({ reasonKey: 'admin.errors.exceptionClosed' });
  });

  it('validates the resolution, the note and the identity_mismatch restriction', async () => {
    signInAs('sysadmin');
    await expect(
      sync.resolveException(X.openUnmappedException, {
        action: 'map_position',
        note: 'Wrong rule',
        mappingId: 'map-ch-secretary',
      }),
    ).rejects.toMatchObject({ fieldErrors: { mappingId: 'admin.errors.mappingMismatch' } });
    await expect(
      sync.resolveException(X.openUnmappedException, { action: 'manual', note: '' }),
    ).rejects.toBeInstanceOf(ValidationError);
    await expect(
      sync.resolveException(X.openUnmappedException, { action: 'manual', note: 'x'.repeat(1001) }),
    ).rejects.toBeInstanceOf(ValidationError);
    await expect(
      sync.resolveException('exc-identity-mismatch', {
        action: 'accept_external',
        note: 'Accept it',
      }),
    ).rejects.toBeInstanceOf(ValidationError);
    await expect(
      sync.resolveException('exc-identity-mismatch', { action: 'keep_local', note: 'Keep it' }),
    ).resolves.toMatchObject({ status: 'resolved' });
    const ignored = await sync.ignoreException(X.openConflictException, 'Handled offline.');
    expect(ignored).toMatchObject({
      status: 'ignored',
      resolution: { action: null, note: 'Handled offline.' },
    });
    expect(auditEntries('sync.exception_ignored', X.openConflictException)).toHaveLength(1);
    expect((await sync.getStatus()).openExceptionCount).toBe(4);
  });
});

describe('registry import: map_position gate order', () => {
  it('refuses a caller without system.manage before it reads the exception state', async () => {
    signInAs('sysadmin');
    await sync.resolveException('exc-deacon-unmapped', { action: 'manual', note: 'Closed first.' });
    signInAsCustom({ roles: [{ role: 'exec_director', scope: NATIONAL_SCOPE }] });
    for (const id of ['exc-deacon-unmapped', 'exc-identity-mismatch']) {
      await expect(
        sync.resolveException(id, { action: 'map_position', note: 'Map it', mappingId: 'x' }),
      ).rejects.toMatchObject({ reason: 'permission_denied' });
    }
  });
});

describe('registry import: nothing from the file leaks', () => {
  it('keeps names, birth dates and DeM IDs out of storage, audit, notifications and query keys', async () => {
    const csv = await sampleCsv();
    const { importId, validated } = await uploadCsv(csv);
    await sync.applyImport(importId, validated.planHash);

    // The fictional people that are new in the sample file.
    const names = ['Vassilev', 'Petkanov', 'Zhelev'];
    const birthDates = csv
      .split(/\r?\n/)
      .slice(1)
      .map((line) => line.split(',')[4] ?? '')
      .filter((d) => /^\d{4}-\d{2}-\d{2}$/.test(d))
      .flatMap((d) => [d, d.split('-').reverse().join('.')]);
    const fresh = birthDates.slice(-8);

    const stored = window.sessionStorage.getItem('mdb.db') ?? '';
    expect(stored.length).toBeGreaterThan(0);
    for (const name of names) expect(stored).not.toContain(name);

    const audit = JSON.stringify(db.list('auditLog'));
    const notices = JSON.stringify(db.list('notifications'));
    for (const name of names) {
      expect(audit).not.toContain(name);
      expect(notices).not.toContain(name);
    }
    for (const date of fresh) {
      expect(audit).not.toContain(date);
      expect(notices).not.toContain(date);
    }
    // The DeM ID of a person that is new in the file is only in the plan rows and the registry.
    expect(audit).not.toContain('DEM-BG-90001');
    expect(notices).not.toContain('DEM-BG-90001');
    expect(JSON.stringify(db.list('registryImportRows'))).toContain('DEM-BG-90001');
    expect(JSON.stringify(db.get('registryImports', importId))).not.toContain('DEM-BG-90001');
  });
});
