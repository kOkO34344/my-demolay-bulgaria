import {
  chapterPeopleListSchema,
  enrichmentListSchema,
  peopleListSchema,
  personRestrictedSchema,
  personSetWaveSchema,
  personViewSchema,
} from '@db/contracts/people';

import { NotFoundError } from '@/data/errors';
import type { PersonRepository } from '@/data/repositories';
import type { Paginated } from '@/domain';
import type { PersonQuery, PersonSummary } from '@/domain/types/people';

import { isUuid } from '../dto';
import { fetchAllPages } from '../paging';
import {
  toChapterPerson,
  toEnrichmentView,
  toPersonDetail,
  toPersonRestricted,
  toPersonSummary,
} from '../peopleDto';
import { callRpc, type SupabaseDeps } from '../rpc';

/** `people_list` clamps `pageSize` to 100. */
const SERVER_PAGE = 100;
const DEFAULT_PAGE_SIZE = 25;

/** The arguments `people_list` reads (`query`, not `q`; wave 0 means "no wave"; "all" is no key). */
function listArgs(query: PersonQuery): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  const search = query.search?.trim();
  if (search) out.query = search;
  if (query.chapterId) out.chapterId = query.chapterId;
  if (query.memberType && query.memberType !== 'all') out.memberType = query.memberType;
  if (query.claimState && query.claimState !== 'all') out.claimState = query.claimState;
  if (query.wave === 'none') out.wave = 0;
  else if (typeof query.wave === 'number') out.wave = query.wave;
  return out;
}

const byName = (a: PersonSummary, b: PersonSummary): number =>
  a.displayName.en.localeCompare(b.displayName.en, 'en') || a.id.localeCompare(b.id);

/**
 * Supabase implementation of `PersonRepository` (M2d.9). `people_list` has no "no email" filter and
 * no sort other than by name, so those two views read every page (at most 1000 people, a few
 * hundred in practice) and filter and sort here; the plain list pages in SQL.
 */
export function createSupabasePersonRepository(deps: SupabaseDeps): PersonRepository {
  const checkId = (id: string): void => {
    if (!isUuid(id)) throw new NotFoundError('person', id);
  };

  async function listPage(args: Record<string, unknown>, page: number, pageSize: number) {
    return callRpc(
      deps,
      'people_list',
      { p_query: { ...args, page, pageSize } },
      { contract: peopleListSchema },
    );
  }

  return {
    async list(query) {
      const args = listArgs(query);
      const page = Math.max(query.page ?? 1, 1);
      const pageSize = Math.min(Math.max(query.pageSize ?? DEFAULT_PAGE_SIZE, 1), SERVER_PAGE);
      const local = query.noEmail === true || query.sort === 'chapter' || query.sort === 'wave';
      if (!local) {
        const dto = await listPage(args, page, pageSize);
        return {
          items: dto.items.map(toPersonSummary),
          total: dto.total,
          page: dto.page,
          pageSize: dto.pageSize,
        };
      }
      const all = (
        await fetchAllPages(
          async ({ page: next }) => {
            const dto = await listPage(args, next, SERVER_PAGE);
            return { items: dto.items, total: dto.total };
          },
          { pageSize: SERVER_PAGE },
        )
      )
        .map(toPersonSummary)
        .filter((row) => !query.noEmail || !row.hasEmail);
      const sorted = all.sort(
        query.sort === 'chapter'
          ? (a, b) =>
              a.chapterId.localeCompare(b.chapterId, 'en', { numeric: true }) || byName(a, b)
          : query.sort === 'wave'
            ? (a, b) => (a.wave ?? 9) - (b.wave ?? 9) || byName(a, b)
            : byName,
      );
      return {
        items: sorted.slice((page - 1) * pageSize, page * pageSize),
        total: sorted.length,
        page,
        pageSize,
      } satisfies Paginated<PersonSummary>;
    },

    async get(id) {
      checkId(id);
      const dto = await callRpc(
        deps,
        'person_get',
        { p_id: id },
        { entity: { type: 'person', id }, contract: personViewSchema },
      );
      return toPersonDetail(dto);
    },

    async getRestricted(id) {
      checkId(id);
      const dto = await callRpc(
        deps,
        'person_restricted_get',
        { p_id: id },
        { entity: { type: 'person', id }, contract: personRestrictedSchema },
      );
      return toPersonRestricted(dto);
    },

    async update(id, input) {
      checkId(id);
      // Only the keys that were given: SQL reads an absent key as "unchanged" and a null as "clear".
      const changes = Object.fromEntries(
        Object.entries(input).filter(([, value]) => value !== undefined),
      );
      const dto = await callRpc(
        deps,
        'person_update',
        { p_id: id, p: changes },
        { audited: true, entity: { type: 'person', id }, contract: personViewSchema },
      );
      return toPersonDetail(dto);
    },

    async setWave(ids, wave) {
      const unique = [...new Set(ids)];
      for (const id of unique) checkId(id);
      const dto = await callRpc(
        deps,
        'person_set_wave',
        { p_ids: unique, p_wave: wave },
        { audited: true, contract: personSetWaveSchema },
      );
      return { changed: dto.updated };
    },

    async listEnrichment(query) {
      const dto = await callRpc(
        deps,
        'enrichment_list',
        { p_query: { page: Math.max(query.page ?? 1, 1), pageSize: query.pageSize ?? 25 } },
        { contract: enrichmentListSchema },
      );
      return {
        items: dto.items.map(toEnrichmentView),
        total: dto.total,
        page: dto.page,
        pageSize: dto.pageSize,
      };
    },

    async listChapter(chapterId, query) {
      if (!isUuid(chapterId)) throw new NotFoundError('chapter', chapterId);
      const dto = await callRpc(
        deps,
        'chapter_people_list',
        {
          p_chapter: chapterId,
          p_query: { page: Math.max(query.page ?? 1, 1), pageSize: query.pageSize ?? 50 },
        },
        { entity: { type: 'chapter', id: chapterId }, contract: chapterPeopleListSchema },
      );
      return {
        items: dto.items.map(toChapterPerson),
        total: dto.total,
        page: dto.page,
        pageSize: dto.pageSize,
      };
    },
  };
}
