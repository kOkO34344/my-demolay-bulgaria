import type { ID, PageQuery, Paginated } from '@/domain';
import type {
  ChapterPerson,
  EnrichmentView,
  PersonDetail,
  PersonQuery,
  PersonRestricted,
  PersonSummary,
  PersonUpdateInput,
  WaveNumber,
} from '@/domain/types/people';

/**
 * The registry of people (M2d). Contract of the Supabase adapter (M2d.9): `people_list`,
 * `person_get`, `person_restricted_get`, `person_update`, `person_set_wave`, `enrichment_list`
 * and `chapter_people_list`. Errors are typed AppErrors; error keys are `peopleDb.errors.*`.
 */
export interface PersonRepository {
  /** `person.read`. Names, ids, chapters, status, claim state and flags: no contact or restricted data. */
  list(query: PersonQuery): Promise<Paginated<PersonSummary>>;
  /** `person.read`; audited (`person.viewed`). The core record with contacts and birth date. */
  get(id: ID): Promise<PersonDetail>;
  /** `person.restricted.read`; audited (`person.restricted_viewed`). */
  getRestricted(id: ID): Promise<PersonRestricted>;
  /** `person.manage`; audited (`person.updated`, changed field names only). */
  update(id: ID, input: PersonUpdateInput): Promise<PersonDetail>;
  /** `person.manage`; audited (`wave.assigned`, count and wave). Up to 200 people. */
  setWave(ids: ID[], wave: WaveNumber | null): Promise<{ changed: number }>;
  /** `person.restricted.read`; audited once per call (`enrichment.viewed`, count only). */
  listEnrichment(query: PageQuery): Promise<Paginated<EnrichmentView>>;
  /** `person.chapter.read` at that chapter; audited (`person.chapter_listed`). Phone only for people not signed up. */
  listChapter(chapterId: ID, query: PageQuery): Promise<Paginated<ChapterPerson>>;
}
