import { describe, expect, it } from 'vitest';

import {
  ageBandOf,
  claimState,
  effectiveMemberType,
  isClaimable,
  isMasterCouncilorPosition,
  isInactiveStatus,
  isMinor,
  mayBeAtLarge,
  missingClaimFields,
  needsParentConsent,
  presumedMinor,
  suggestedWave,
} from './people';

const NOW = new Date('2026-10-13T10:00:00.000Z'); // 13 October 2026, Sofia

describe('claimState', () => {
  const base = {
    claimedUserId: null,
    accountStatus: null,
    hasPendingInvitation: false,
    isMinor: false,
  };
  it('derives each of the five states', () => {
    expect(claimState(base)).toBe('unclaimed');
    expect(claimState({ ...base, hasPendingInvitation: true })).toBe('invited');
    expect(claimState({ ...base, claimedUserId: 'u', accountStatus: 'active' })).toBe('claimed');
    expect(claimState({ ...base, claimedUserId: 'u', accountStatus: 'pending' })).toBe('claimed');
    expect(
      claimState({ ...base, claimedUserId: 'u', accountStatus: 'pending', isMinor: true }),
    ).toBe('minor_waiting');
    // A rejected or erased account leaves the record claimable again.
    expect(claimState({ ...base, claimedUserId: 'u', accountStatus: null })).toBe('lost');
    expect(
      claimState({ ...base, claimedUserId: 'u', accountStatus: null, hasPendingInvitation: true }),
    ).toBe('lost');
  });

  it('says which states can still be sent a link', () => {
    expect(['unclaimed', 'invited', 'lost'].every((s) => isClaimable(s as never))).toBe(true);
    expect(isClaimable('claimed')).toBe(false);
    expect(isClaimable('minor_waiting')).toBe(false);
  });
});

describe('age rules on the Sofia date', () => {
  it('turns 12, 14, 18 and 21 on the birthday, not the day before', () => {
    // 12th birthday on 13 October 2026.
    expect(needsParentConsent('2014-10-13', NOW)).toBe(true);
    // 14th: the day before it is still under 14, the day of it is not.
    expect(needsParentConsent('2012-10-14', NOW)).toBe(true);
    expect(needsParentConsent('2012-10-13', NOW)).toBe(false);
    // 18th.
    expect(isMinor('2008-10-14', NOW)).toBe(true);
    expect(isMinor('2008-10-13', NOW)).toBe(false);
    // 21st.
    expect(effectiveMemberType('active', '2005-10-14', NOW)).toBe('active');
    expect(effectiveMemberType('active', '2005-10-13', NOW)).toBe('senior');
  });

  it('uses the Europe/Sofia calendar date, not the UTC date', () => {
    // 22:30 UTC on 13 October is 01:30 on 14 October in Sofia (UTC+3 until 25 October).
    const lateEvening = new Date('2026-10-13T22:30:00.000Z');
    expect(effectiveMemberType('active', '2005-10-14', lateEvening)).toBe('senior');
    expect(effectiveMemberType('active', '2005-10-14', NOW)).toBe('active');
  });

  it('handles a leap-day birth date', () => {
    // Born 29 February 2008: the birthday is 1 March in a non-leap year.
    expect(isMinor('2008-02-29', new Date('2026-02-28T10:00:00Z'))).toBe(true);
    expect(isMinor('2008-02-29', new Date('2026-03-01T10:00:00Z'))).toBe(false);
  });

  it('treats a missing birth date as unknown, not as a minor', () => {
    expect(isMinor(null, NOW)).toBe(false);
    expect(needsParentConsent(null, NOW)).toBe(false);
    expect(ageBandOf(null, NOW)).toBeNull();
    expect(effectiveMemberType('active', null, NOW)).toBe('active');
    // The claim preview presumes a minor only for an active member who has not said.
    expect(presumedMinor('active', null, NOW)).toBe(true);
    expect(presumedMinor('senior', null, NOW)).toBe(false);
    expect(presumedMinor('active', '2000-01-01', NOW)).toBe(false);
  });

  it('bands ages with 12 to 17 first', () => {
    expect(ageBandOf('2014-10-13', NOW)).toBe('12_17');
    expect(ageBandOf('2008-10-14', NOW)).toBe('12_17');
    expect(ageBandOf('2008-10-13', NOW)).toBe('18_20');
  });
});

describe('effectiveMemberType', () => {
  it('leaves seniors and advisors alone and honours a passed majority date', () => {
    expect(effectiveMemberType('advisor', '1970-01-01', NOW)).toBe('advisor');
    expect(effectiveMemberType('senior', '2005-01-01', NOW)).toBe('senior');
    expect(effectiveMemberType('active', null, NOW, '2026-10-13')).toBe('senior');
    expect(effectiveMemberType('active', null, NOW, '2026-10-14')).toBe('active');
  });
});

describe('suggestedWave', () => {
  it('suggests 1 for advisors, 2 for a current Master Councilor and 3 for everyone else', () => {
    expect(suggestedWave({ memberType: 'advisor', positions: [] })).toBe(1);
    expect(
      suggestedWave({ memberType: 'active', positions: [{ title: 'Master Councilor' }] }),
    ).toBe(2);
    expect(suggestedWave({ memberType: 'active', positions: [{ title: 'Главен съветник' }] })).toBe(
      2,
    );
    expect(
      suggestedWave({ memberType: 'active', positions: [{ title: 'Senior Councilor' }] }),
    ).toBe(3);
    expect(suggestedWave({ memberType: 'senior', positions: [] })).toBe(3);
    // An advisor who is also a Master Councilor is still wave 1.
    expect(
      suggestedWave({ memberType: 'advisor', positions: [{ title: 'Master Councilor' }] }),
    ).toBe(1);
  });

  it('never takes a deputy or national title for a Master Councilor', () => {
    expect(isMasterCouncilorPosition({ title: 'Deputy Master Councilor' })).toBe(false);
    expect(isMasterCouncilorPosition({ title: 'National Master Councilor' })).toBe(false);
    expect(isMasterCouncilorPosition({ title: 'x', code: 'CH_MASTER_COUNCILOR' })).toBe(true);
  });
});

describe('missingClaimFields', () => {
  it('lists what the record lacks', () => {
    expect(missingClaimFields({ birthDate: null, phone: null, addressLine: null })).toEqual([
      'birthDate',
      'phone',
      'address',
    ]);
    expect(
      missingClaimFields({ birthDate: '2000-01-01', phone: '+359 000 000 001', addressLine: 'x' }),
    ).toEqual([]);
    expect(
      missingClaimFields({ birthDate: '2000-01-01', phone: ' ', addressLine: null, city: 'Y' }),
    ).toEqual(['phone']);
  });
});

describe('mayBeAtLarge', () => {
  it('lets only advisors be at large, in any other chapter kind anyone', () => {
    expect(mayBeAtLarge('at_large', 'advisor')).toBe(true);
    expect(mayBeAtLarge('at_large', 'active')).toBe(false);
    expect(mayBeAtLarge('at_large', 'senior')).toBe(false);
    expect(mayBeAtLarge('national_staff', 'active')).toBe(true);
    expect(mayBeAtLarge('chapter', 'senior')).toBe(true);
  });
});

describe('isInactiveStatus', () => {
  it('reads "inactive" case-insensitively and ignores spaces', () => {
    expect(isInactiveStatus('Inactive')).toBe(true);
    expect(isInactiveStatus('  INACTIVE ')).toBe(true);
    expect(isInactiveStatus('Active')).toBe(false);
    expect(isInactiveStatus('Senior DeMolay')).toBe(false);
    expect(isInactiveStatus(null)).toBe(false);
  });
});
