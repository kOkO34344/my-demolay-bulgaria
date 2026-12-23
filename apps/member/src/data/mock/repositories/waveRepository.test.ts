import { describe, expect, it } from 'vitest';

import { ConflictError, ForbiddenError, ValidationError } from '@/data/errors';
import { db } from '@/data/store';

import { auditEntries, signInAs } from '../testing';
import { createMockWaveRepository } from './waveRepository';

const waves = createMockWaveRepository();
const idOf = (demId: string) => db.list('personRecords').find((p) => p.demId === demId)!.id;

describe('mock wave repository', () => {
  it('is for system administrators only', async () => {
    for (const persona of ['active_member', 'national_coordinator'] as const) {
      signInAs(persona);
      expect(await waves.list().catch((e: unknown) => e)).toBeInstanceOf(ForbiddenError);
    }
    signInAs('sysadmin');
    expect((await waves.list()).map((w) => w.wave)).toEqual([1, 2, 3]);
  });

  it('previews counts only and never names a person', async () => {
    signInAs('sysadmin');
    const preview = await waves.preview(3);
    expect(preview.eligible).toBeGreaterThan(0);
    expect(preview.withoutEmail).toBeGreaterThanOrEqual(0);
    expect(JSON.stringify(preview)).not.toMatch(/pr-0|@|990/);
    expect(await waves.preview(7 as never).catch((e: unknown) => e)).toBeInstanceOf(
      ValidationError,
    );
  });

  it('refuses to open without a confirmation, before any write', async () => {
    signInAs('sysadmin');
    const before = db.list('invitations').length;
    const result = await waves
      .open(2, { confirm: false as unknown as true })
      .catch((e: unknown) => e);
    expect(result).toBeInstanceOf(ValidationError);
    expect(db.list('invitations').length).toBe(before);
    expect(db.get('rolloutWaves', '2')?.status).toBe('planned');
  });

  it('opens a wave: one pending claim invitation per eligible person, links in demo only, counts-only audit', async () => {
    signInAs('sysadmin');
    const preview = await waves.preview(2);
    const result = await waves.open(2, { confirm: true });
    expect(result.sent).toBe(preview.eligible);
    expect(result.delivery).toBe('simulated');
    expect(result.links?.length).toBe(result.sent);
    expect((await waves.list()).find((w) => w.wave === 2)?.status).toBe('open');
    const [entry] = auditEntries('wave.opened');
    expect(JSON.stringify(entry?.metadata)).not.toMatch(/@|token/i);
    const again = await waves.open(2, { confirm: true });
    expect(again.sent).toBe(0);
    const perPerson = db
      .list('invitations')
      .filter((i) => i.kind === 'claim' && i.status === 'pending')
      .map((i) => i.personId);
    expect(new Set(perPerson).size).toBe(perPerson.length);
  });

  it('reminds only an open wave, and not again within seven days', async () => {
    signInAs('sysadmin');
    expect(await waves.remind(2, { confirm: true }).catch((e: unknown) => e)).toBeInstanceOf(
      ConflictError,
    );
    await waves.open(2, { confirm: true });
    const reminded = await waves.remind(2, { confirm: true });
    expect(reminded.sent).toBe(0);
  });

  it('closes a wave once and audits it', async () => {
    signInAs('sysadmin');
    const closed = await waves.close(2);
    expect(closed.status).toBe('closed');
    expect((await waves.close(2)).status).toBe('closed');
    expect(auditEntries('wave.closed')).toHaveLength(1);
    expect(await waves.open(2, { confirm: true }).catch((e: unknown) => e)).toBeInstanceOf(
      ConflictError,
    );
  });

  it('sends one link to a person of an open wave and refuses a person with no wave', async () => {
    signInAs('sysadmin');
    expect(await waves.sendOne(idOf('990023')).catch((e: unknown) => e)).toBeInstanceOf(
      ConflictError,
    );
    await waves.open(1, { confirm: true });
    // Someone who was skipped for want of an email, now given one, is sent a link on their own.
    const skipped = db
      .list('personRecords')
      .find((p) => p.rolloutWave === 1 && !p.email && !p.claimedUserId);
    if (skipped) {
      db.upsert('personRecords', { ...skipped, email: 'late.addition@example.test' });
      const result = await waves.sendOne(skipped.id);
      expect(result.sent).toBe(1);
    }
    // A person already sent a link is not eligible again.
    const sent = db.list('personRecords').find((p) => p.rolloutWave === 1 && p.claimSendCount > 0)!;
    expect(await waves.sendOne(sent.id).catch((e: unknown) => e)).toBeInstanceOf(ConflictError);
  });
});
