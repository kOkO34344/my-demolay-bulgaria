import { afterEach, beforeEach } from 'vitest';

import { resetClock, setClock } from '@/lib/clock';
import {
  describeDuesContract,
  type DuesContractRole,
} from '@/test/contracts/duesRepository.contract';

import { applyGoldenDues } from '../seed/duesGolden';
import { signInAs } from '../testing';
import { createMockDuesRepository } from './duesRepository';

/** The mock against the shared dues contract (the Supabase adapter runs the same file in its integration test). */
const dues = createMockDuesRepository();
const PERSONA = {
  member: 'active_member',
  parent: 'parent',
  treasurer: 'chapter_treasurer',
  admin: 'sysadmin',
} as const satisfies Record<DuesContractRole, string>;

beforeEach(() => {
  setClock(new Date('2027-01-10T09:00:00Z'));
  applyGoldenDues(['ch-1', 'ch-2']);
});
afterEach(() => resetClock());

describeDuesContract('mock', {
  as: (role) => {
    signInAs(PERSONA[role]);
    return Promise.resolve(dues);
  },
  child: () => 'u-member',
  otherChapter: () => 'ch-2',
  today: () => '2027-01-10',
});
