import { describe, expect, it } from 'vitest';

import type { ConsentRecord } from '../types/members';

import { acceptedVersion, consentStatusOf, hasPhotoConsent } from './consents';

const CURRENT = { privacy: '2027-01', terms: '2027-01', photo: '2027-01' };
const row = (kind: ConsentRecord['kind'], version: string, at: string, granted?: boolean) =>
  ({
    kind,
    version,
    acceptedAt: at,
    ...(granted === undefined ? {} : { granted }),
  }) as ConsentRecord;

describe('consentStatusOf', () => {
  it('is empty for a person who has accepted the current versions', () => {
    const rows = [
      row('privacy', '2027-01', '2027-01-15T10:00:00Z'),
      row('terms', '2027-01', '2027-01-15T10:00:00Z'),
      row('photo', '2027-01', '2027-01-15T10:00:00Z'),
    ];
    expect(consentStatusOf(rows, CURRENT, false)).toEqual({
      current: CURRENT,
      accepted: CURRENT,
      stale: [],
      photoChanged: false,
      needsParent: false,
    });
  });

  it('lists the stale required kinds, privacy first', () => {
    const rows = [
      row('terms', '2026-09', '2026-10-01T00:00:00Z'),
      row('privacy', '2026-09', '2026-10-01T00:00:00Z'),
    ];
    expect(consentStatusOf(rows, CURRENT, false).stale).toEqual(['privacy', 'terms']);
  });

  it('counts a person with no rows as stale, and only the older kind when one is current', () => {
    expect(consentStatusOf([], CURRENT, false).stale).toEqual(['privacy', 'terms']);
    const rows = [
      row('privacy', '2027-01', '2027-01-15T10:00:00Z'),
      row('terms', '2026-09', '2026-10-01T00:00:00Z'),
    ];
    expect(consentStatusOf(rows, CURRENT, false).stale).toEqual(['terms']);
  });

  it('asks about the photo again only for an older grant; a declined photo or an up to date one never asks', () => {
    const base = [
      row('privacy', '2027-01', '2027-01-15T10:00:00Z'),
      row('terms', '2027-01', '2027-01-15T10:00:00Z'),
    ];
    const older = [...base, row('photo', '2026-09', '2026-10-01T00:00:00Z')];
    expect(consentStatusOf(older, CURRENT, false)).toMatchObject({ photoChanged: true, stale: [] });
    const declined = [...base, row('photo', '2026-09', '2026-10-01T00:00:00Z', false)];
    expect(consentStatusOf(declined, CURRENT, false).photoChanged).toBe(false);
    expect(consentStatusOf(base, CURRENT, false).photoChanged).toBe(false);
    const grantedThenDeclined = [
      row('photo', '2026-09', '2026-10-01T00:00:00Z'),
      row('photo', '2026-09', '2026-11-01T00:00:00Z', false),
    ];
    expect(consentStatusOf(grantedThenDeclined, CURRENT, false).photoChanged).toBe(false);
  });

  it('needs a parent only for a person under 14 with something stale', () => {
    expect(consentStatusOf([], CURRENT, true).needsParent).toBe(true);
    const current = [
      row('privacy', '2027-01', '2027-01-15T10:00:00Z'),
      row('terms', '2027-01', '2027-01-15T10:00:00Z'),
    ];
    expect(consentStatusOf(current, CURRENT, true).needsParent).toBe(false);
    expect(consentStatusOf([], CURRENT, false).needsParent).toBe(false);
  });
});

describe('latest rows', () => {
  it('takes the latest granted version, and the later stored row on a tie', () => {
    const rows = [
      row('terms', '2026-09', '2026-10-01T00:00:00Z'),
      row('terms', '2027-01', '2027-01-15T00:00:00Z'),
      row('terms', '2026-12', '2026-12-01T00:00:00Z', false),
    ];
    expect(acceptedVersion(rows, 'terms')).toBe('2027-01');
    const tie = [
      row('photo', 'a', '2027-01-01T00:00:00Z'),
      row('photo', 'b', '2027-01-01T00:00:00Z', false),
    ];
    expect(hasPhotoConsent(tie)).toBe(false);
    expect(acceptedVersion(tie, 'photo')).toBe('a');
  });
});
