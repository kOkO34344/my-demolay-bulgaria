import { afterEach, describe, expect, it } from 'vitest';

import { ValidationError } from '@/data/errors';
import { TOUR_KEYS, type TourKey } from '@/domain';

import { signInAs } from '../testing';
import { createMockTourRepository } from './tourRepository';

const tours = createMockTourRepository();

afterEach(() => localStorage.removeItem('dm.demo.tours'));

describe('mock tour repository', () => {
  it('starts every persona unseen', async () => {
    signInAs('active_member');
    expect(await tours.seen()).toEqual([]);
    signInAs('sysadmin');
    expect(await tours.seen()).toEqual([]);
  });

  it('marks keys seen, in order and without duplicates; a repeat changes nothing', async () => {
    signInAs('active_member');
    expect(await tours.markSeen(['sysadmin', 'member', 'member'])).toEqual(['member', 'sysadmin']);
    expect(await tours.markSeen(['member'])).toEqual(['member', 'sysadmin']);
    expect(await tours.seen()).toEqual(['member', 'sysadmin']);
  });

  it('keeps each person to their own keys', async () => {
    signInAs('active_member');
    await tours.markSeen(['member']);
    signInAs('parent');
    expect(await tours.seen()).toEqual([]);
    await tours.markSeen(['parent']);
    signInAs('active_member');
    expect(await tours.seen()).toEqual(['member']);
  });

  it('refuses a key outside the allowlist, an empty list and more than 20 keys', async () => {
    signInAs('active_member');
    await expect(tours.markSeen(['admin_everything' as TourKey])).rejects.toBeInstanceOf(
      ValidationError,
    );
    await expect(tours.markSeen([])).rejects.toBeInstanceOf(ValidationError);
    await expect(tours.markSeen(Array(21).fill('member') as TourKey[])).rejects.toBeInstanceOf(
      ValidationError,
    );
    expect(await tours.seen()).toEqual([]);
  });

  it('reset forgets the caller only', async () => {
    signInAs('active_member');
    await tours.markSeen(['member']);
    signInAs('parent');
    await tours.markSeen(['parent']);
    await tours.reset();
    expect(await tours.seen()).toEqual([]);
    signInAs('active_member');
    expect(await tours.seen()).toEqual(['member']);
  });

  it('the demo switch reads every key as seen until a reset', async () => {
    signInAs('active_member');
    localStorage.setItem('dm.demo.tours', 'off');
    expect(await tours.seen()).toEqual([...TOUR_KEYS].sort());
    await tours.reset();
    expect(localStorage.getItem('dm.demo.tours')).toBeNull();
    expect(await tours.seen()).toEqual([]);
  });
});
