import type { PersonRepository } from '@/data/repositories';

import { notYet } from '../notYet';
import type { SupabaseDeps } from '../rpc';

/** Stub (M2d.2): every method waits for M2d.9, which maps them to `people_list`, `person_get` and the other RPCs. */
export function createSupabasePersonRepository(_deps: SupabaseDeps): PersonRepository {
  return {
    list: () => notYet('people_list'),
    get: () => notYet('person_get'),
    getRestricted: () => notYet('person_restricted_get'),
    update: () => notYet('person_update'),
    setWave: () => notYet('person_set_wave'),
    listEnrichment: () => notYet('enrichment_list'),
    listChapter: () => notYet('chapter_people_list'),
  };
}
