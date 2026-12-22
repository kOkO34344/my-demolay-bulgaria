import type { PersonRepository } from '@/data/repositories';

import { notYet } from '../notYet';
import type { SupabaseDeps } from '../rpc';

/** Stub (M2d.2): every method waits for M2d.9, which maps them to `people_list`, `person_get` and the other RPCs. */
export function createSupabasePersonRepository(_deps: SupabaseDeps): PersonRepository {
  return {
    list: () => notYet('people.list'),
    get: () => notYet('people.get'),
    getRestricted: () => notYet('people.getRestricted'),
    update: () => notYet('people.update'),
    setWave: () => notYet('people.setWave'),
    listEnrichment: () => notYet('people.listEnrichment'),
    listChapter: () => notYet('people.listChapter'),
  };
}
