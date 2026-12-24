import { describe, expect, it } from 'vitest';

import {
  ConflictError,
  ForbiddenError,
  NotFoundError,
  UnauthorizedError,
  ValidationError,
} from '@/data/errors';
import { STALE_CONSENT_USER_ID } from '@/data/mock/seed/legal';
import { currentConsentVersions, setMockConsentVersions } from '@/data/mock/services/consents';
import { db } from '@/data/store';
import { DEMO_USER_IDS } from '@/data/mock/seed/demoAccounts';
import { clock } from '@/lib/clock';

import { auditEntries, signInAs, signInAsUser } from '../testing';
import { createMockLegalRepository } from './legalRepository';

const legal = createMockLegalRepository();

/** Makes a seeded member a child of 13 whose accepted versions are older than the current ones. */
function makeChildStale(userId: string): void {
  const year = clock.now().getUTCFullYear() - 13;
  db.update('members', userId, (m) => ({
    ...m,
    private: {
      ...m.private,
      birthDate: `${year}-01-01`,
      consents: m.private.consents.map((c) => ({ ...c, version: '2026-09' })),
    },
  }));
}

describe('consentStatus', () => {
  it('is signed-out unauthorized', async () => {
    db.setMeta('session', null);
    await expect(legal.consentStatus()).rejects.toBeInstanceOf(UnauthorizedError);
  });

  it('is up to date for every demo persona at the launch version', async () => {
    for (const persona of [
      'active_member',
      'parent',
      'chapter_secretary',
      'chapter_chairman',
      'national_coordinator',
      'sysadmin',
    ] as const) {
      signInAs(persona);
      const status = await legal.consentStatus();
      expect(status.stale, persona).toEqual([]);
      expect(status.photoChanged, persona).toBe(false);
      expect(status.current.terms).toBe('2027-01');
    }
  });

  it('sends the seeded member with older versions to the gate', async () => {
    signInAsUser(STALE_CONSENT_USER_ID);
    const status = await legal.consentStatus();
    expect(status.stale).toEqual(['privacy', 'terms']);
    expect(status.photoChanged).toBe(true);
    expect(status.accepted.privacy).toBe('2026-09');
    expect(status.needsParent).toBe(false);
  });

  it('a version bump makes every persona with an older accepted version stale, administrators too', async () => {
    setMockConsentVersions({ terms: '2027-03' });
    for (const persona of ['active_member', 'chapter_secretary', 'sysadmin'] as const) {
      signInAs(persona);
      expect((await legal.consentStatus()).stale, persona).toEqual(['terms']);
    }
    expect(currentConsentVersions().privacy).toBe('2027-01');
  });

  it('flags a child under 14 as needing a parent, and carries no birth date', async () => {
    makeChildStale(DEMO_USER_IDS.active_member);
    signInAs('active_member');
    const status = await legal.consentStatus();
    expect(status.needsParent).toBe(true);
    expect(JSON.stringify(status)).not.toMatch(/birth/i);
  });
});

describe('acceptCurrent', () => {
  it('records one row per stale kind with its own version, one batch, and an audit entry', async () => {
    signInAsUser(STALE_CONSENT_USER_ID);
    const status = await legal.acceptCurrent({ kinds: ['privacy', 'terms'] });
    expect(status.stale).toEqual([]);
    const rows = db
      .require('members', STALE_CONSENT_USER_ID, 'member')
      .private.consents.filter((c) => c.version === '2027-01');
    expect(rows.map((r) => r.kind).sort()).toEqual(['privacy', 'terms']);
    expect(new Set(rows.map((r) => r.batchId)).size).toBe(1);
    expect(auditEntries('member.consents_reaccepted')).toHaveLength(1);
  });

  it('is a replay when repeated: nothing more is written', async () => {
    signInAsUser(STALE_CONSENT_USER_ID);
    await legal.acceptCurrent({ kinds: ['privacy', 'terms'] });
    const before = db.require('members', STALE_CONSENT_USER_ID, 'member').private.consents.length;
    await legal.acceptCurrent({ kinds: ['privacy', 'terms'] });
    expect(db.require('members', STALE_CONSENT_USER_ID, 'member').private.consents).toHaveLength(
      before,
    );
  });

  it('refuses when a stale kind is not listed', async () => {
    signInAsUser(STALE_CONSENT_USER_ID);
    const error = await legal.acceptCurrent({ kinds: ['privacy'] }).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ValidationError);
    expect((error as ValidationError).fieldErrors).toEqual({ kinds: 'legalDb.errors.allRequired' });
  });

  it('refuses a kind other than privacy and terms, and a call with nothing', async () => {
    signInAsUser(STALE_CONSENT_USER_ID);
    const photo = await legal.acceptCurrent({ kinds: ['photo'] as never }).catch((e: unknown) => e);
    expect((photo as ValidationError).fieldErrors).toEqual({ kinds: 'dbCore.errors.invalidInput' });
    const nothing = await legal.acceptCurrent({} as never).catch((e: unknown) => e);
    expect(nothing).toBeInstanceOf(ValidationError);
  });

  it('photo is optional: accepting without a choice leaves the photo as it was', async () => {
    signInAsUser(STALE_CONSENT_USER_ID);
    const status = await legal.acceptCurrent({ kinds: ['privacy', 'terms'] });
    expect(status.photoChanged).toBe(true);
    expect(status.stale).toEqual([]);
  });

  it('records a photo choice: a decline is a row with its version and is never asked again', async () => {
    signInAsUser(STALE_CONSENT_USER_ID);
    const status = await legal.acceptCurrent({ kinds: ['privacy', 'terms'], photo: false });
    expect(status.photoChanged).toBe(false);
    const photo = db
      .require('members', STALE_CONSENT_USER_ID, 'member')
      .private.consents.filter((c) => c.kind === 'photo')
      .at(-1);
    expect(photo).toMatchObject({ version: '2027-01', granted: false });
  });

  it('accepts a photo choice alone with no kinds when nothing else is stale', async () => {
    signInAs('active_member');
    const status = await legal.acceptCurrent({ kinds: [], photo: true });
    expect(status.photoChanged).toBe(false);
  });

  it('refuses a child under 14 with parentMustAccept, before the allRequired check', async () => {
    makeChildStale(DEMO_USER_IDS.active_member);
    signInAs('active_member');
    const error = await legal.acceptCurrent({ kinds: [] }).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ConflictError);
    expect((error as ConflictError).reasonKey).toBe('legalDb.errors.parentMustAccept');
  });

  it('refuses a suspended account', async () => {
    signInAsUser(STALE_CONSENT_USER_ID);
    db.update('users', STALE_CONSENT_USER_ID, (u) => ({ ...u, status: 'suspended' }));
    await expect(legal.acceptCurrent({ kinds: ['privacy', 'terms'] })).rejects.toBeInstanceOf(
      ForbiddenError,
    );
  });
});

describe('parentRenew', () => {
  it('records the current consents for the linked child under 14, given by the parent', async () => {
    makeChildStale(DEMO_USER_IDS.active_member);
    signInAs('parent');
    const result = await legal.parentRenew({ childId: DEMO_USER_IDS.active_member });
    expect(result.childId).toBe(DEMO_USER_IDS.active_member);
    expect(result.status.stale).toEqual([]);
    const rows = db
      .require('members', DEMO_USER_IDS.active_member, 'member')
      .private.consents.filter((c) => c.version === '2027-01');
    expect(rows.length).toBeGreaterThan(0);
    expect(rows.every((r) => r.givenByUserId === DEMO_USER_IDS.parent)).toBe(true);
  });

  it('refuses a caller who is not a parent, a child who is not theirs, and a child of 14 or more', async () => {
    makeChildStale(DEMO_USER_IDS.active_member);
    signInAs('active_member');
    await expect(
      legal.parentRenew({ childId: DEMO_USER_IDS.active_member }),
    ).rejects.toBeInstanceOf(ForbiddenError);
    signInAs('parent');
    await expect(
      legal.parentRenew({ childId: DEMO_USER_IDS.chapter_secretary }),
    ).rejects.toBeInstanceOf(NotFoundError);
    db.update('members', DEMO_USER_IDS.active_member, (m) => ({
      ...m,
      private: { ...m.private, birthDate: '2009-05-14' },
    }));
    const error = await legal
      .parentRenew({ childId: DEMO_USER_IDS.active_member })
      .catch((e: unknown) => e);
    expect((error as ConflictError).reasonKey).toBe('peopleDb.errors.childGivesOwnConsent');
  });

  it('says nothingToRenew when the child is up to date', async () => {
    makeChildStale(DEMO_USER_IDS.active_member);
    signInAs('parent');
    await legal.parentRenew({ childId: DEMO_USER_IDS.active_member });
    const error = await legal
      .parentRenew({ childId: DEMO_USER_IDS.active_member })
      .catch((e: unknown) => e);
    expect((error as ConflictError).reasonKey).toBe('legalDb.errors.nothingToRenew');
  });
});
