/// <reference types="node" />
/**
 * M2f.7: the Supabase dues adapter against the local full stack, with the same contract file the mock runs
 * (`src/test/contracts/duesRepository.contract.ts`). The fixture personas: the active member, the parent linked to that
 * member, the Treasurer of chapter 1 and a sysadmin; the people of `99_dues.sql` are found by DeM ID.
 */
import { afterAll } from 'vitest';

import type { Repositories } from '@/data/repositories';
import { personaTable } from '@/test/stack/env';
import {
  describeDuesContract,
  type DuesContractRole,
} from '@/test/contracts/duesRepository.contract';

import { disposeAll, signIn } from '../testing/peopleStack';

const PERSONA = {
  member: 'u-member',
  parent: 'u-parent',
  treasurer: 'u-treasurer',
  admin: 'u-admin',
} as const satisfies Record<DuesContractRole, string>;
const CHAPTER_2 = 'c0a00000-0000-4000-8000-000000000002';

const signedIn = new Map<DuesContractRole, Promise<Repositories>>();
afterAll(() => disposeAll());

/** The date in Sofia, the day the database calls today (`internal.sofia_date`). */
const sofiaToday = () =>
  new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Sofia' }).format(new Date());

describeDuesContract('supabase', {
  as: async (role) => {
    if (!signedIn.has(role)) signedIn.set(role, signIn(PERSONA[role]));
    return (await (signedIn.get(role) as Promise<Repositories>)).dues;
  },
  child: () => personaTable()['u-member']?.id ?? '',
  otherChapter: () => CHAPTER_2,
  today: sofiaToday,
});
