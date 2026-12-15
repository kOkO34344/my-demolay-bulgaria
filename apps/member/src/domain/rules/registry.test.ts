import { describe, expect, it } from 'vitest';

import { SYNC_EXCEPTION_KINDS } from '@/domain';

import {
  allowedResolutionActions,
  identityKey,
  isRegistryAdult,
  normalizeRegistryDate,
} from './registry';

describe('allowedResolutionActions', () => {
  it('narrows the actions per kind', () => {
    expect(allowedResolutionActions('unmapped_position')).toEqual([
      'map_position',
      'keep_local',
      'manual',
    ]);
    expect(allowedResolutionActions('duplicate_member')).toEqual([
      'keep_local',
      'accept_external',
      'manual',
    ]);
    expect(allowedResolutionActions('unknown_chapter')).toEqual(['assign_chapter', 'manual']);
    expect(allowedResolutionActions('conflict')).toEqual([
      'accept_external',
      'keep_local',
      'manual',
    ]);
    expect(allowedResolutionActions('left_registry')).toEqual(['keep_local', 'manual']);
    expect(allowedResolutionActions('missing_consent')).toEqual(['keep_local', 'manual']);
  });

  it('offers only "keep local" or "manual" for an identity mismatch', () => {
    expect(allowedResolutionActions('identity_mismatch')).toEqual(['keep_local', 'manual']);
  });

  it('offers at least one action for every kind', () => {
    for (const kind of SYNC_EXCEPTION_KINDS) {
      expect(allowedResolutionActions(kind).length).toBeGreaterThan(0);
    }
  });
});

describe('normalizeRegistryDate', () => {
  it('accepts the three formats', () => {
    expect(normalizeRegistryDate('2006-03-04')).toBe('2006-03-04');
    expect(normalizeRegistryDate('04.03.2006')).toBe('2006-03-04');
    expect(normalizeRegistryDate('4/3/2006')).toBe('2006-03-04');
    expect(normalizeRegistryDate(' 04/03/2006 ')).toBe('2006-03-04');
  });

  it('refuses everything else', () => {
    for (const bad of [
      '',
      '2006-13-01',
      '31.02.2006',
      '2006/03/04',
      '04-03-2006',
      '04.03/2006',
      'x',
    ]) {
      expect(normalizeRegistryDate(bad), bad).toBeNull();
    }
  });
});

describe('identityKey', () => {
  it('is deterministic, normalised and keyed by the salt', () => {
    const key = identityKey('DEM-1', '2006-03-04', 'Petrov', 'salt-a');
    expect(key).toMatch(/^[0-9a-f]{16}$/);
    expect(identityKey(' dem-1 ', '2006-03-04', ' PETROV ', 'salt-a')).toBe(key);
    expect(identityKey('DEM-1', '2006-03-04', 'Petrov', 'salt-b')).not.toBe(key);
    expect(identityKey('DEM-1', '2006-03-05', 'Petrov', 'salt-a')).not.toBe(key);
    expect(identityKey('DEM-1', '2006-03-04', 'Ivanov', 'salt-a')).not.toBe(key);
  });

  it('does not contain the inputs', () => {
    const key = identityKey('DEM-1', '2006-03-04', 'Petrov', 'salt');
    expect(key).not.toContain('2006');
    expect(key.toLowerCase()).not.toContain('petrov');
  });
});

describe('isRegistryAdult', () => {
  const now = new Date('2026-12-14T10:00:00Z');
  it('is true from the 18th birthday on', () => {
    expect(isRegistryAdult('2008-12-14', now)).toBe(true);
    expect(isRegistryAdult('2008-12-15', now)).toBe(false);
    expect(isRegistryAdult('1990-01-01', now)).toBe(true);
  });
  it('is false for a malformed date', () => {
    expect(isRegistryAdult('not-a-date', now)).toBe(false);
  });
});
