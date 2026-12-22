import { z } from 'zod';

import { chapterDetailSchema, chapterListSchema, chapterSchema } from '@db/contracts/foundation';

import { NotFoundError } from '@/data/errors';
import type { ChapterRepository } from '@/data/repositories';
import type { ChapterInput, ChapterSummary, DirectoryEntry } from '@/domain';

import { isUuid } from '../dto';
import { callRpc, type SupabaseDeps } from '../rpc';
import { unwrapItems } from '../paging';

/** A chapter picture is shown only when it is an absolute URL; there is no chapter bucket. */
function chapterImage(value: string | null): string | null {
  return value !== null && /^https?:\/\//i.test(value) ? value : null;
}

/** `meeting` is null for callers without `chapter.read` (row C3); the type allows it. */
function toChapter<T extends { imageUrl: string | null }>(dto: T): T {
  return { ...dto, imageUrl: chapterImage(dto.imageUrl) };
}

const localized = z.strictObject({ en: z.string(), bg: z.string() });
const isoDateTime = z.string().regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/);
/** `chapter_summaries`: counts, the chapter name and one timestamp; no member data. */
const chapterSummariesSchema = z.strictObject({
  items: z.array(
    z.strictObject({
      chapterId: z.string(),
      name: localized,
      status: z.enum(['active', 'inactive']),
      memberCount: z.number().int(),
      activeMemberCount: z.number().int(),
      leaderCount: z.number().int(),
      upcomingEventCount: z.number().int(),
      publishedAnnouncementCount30d: z.number().int().nullable(),
      pendingApprovalCount: z.number().int().nullable(),
      lastActivityAt: isoDateTime.nullable(),
    }),
  ),
  total: z.number().int(),
});

/** `chapter_list` order: English name, then id. */
function compareSummaries(a: ChapterSummary, b: ChapterSummary): number {
  if (a.name.en !== b.name.en) return a.name.en < b.name.en ? -1 : 1;
  return a.chapterId < b.chapterId ? -1 : a.chapterId > b.chapterId ? 1 : 0;
}

/** The whole record the database writes: the form sends every field and the image stays empty. */
function chapterPayload(input: ChapterInput): Record<string, unknown> {
  const image = input.imageUrl && /^https?:\/\//i.test(input.imageUrl) ? input.imageUrl : null;
  return { ...input, imageUrl: image };
}

/**
 * Supabase implementation of `ChapterRepository`. M4a.3 wrote `list` and `get` (the shell reads
 * chapter names on every page); this file adds the leaders' signed avatars, `summaries` and the
 * two writes.
 */
export function createSupabaseChapterRepository(deps: SupabaseDeps): ChapterRepository {
  return {
    async list() {
      const rows = await callRpc(deps, 'chapter_list', {}, { contract: chapterListSchema });
      return rows.map((row) => toChapter(row));
    },

    async get(chapterId) {
      if (!isUuid(chapterId)) throw new NotFoundError('chapter', chapterId);
      const row = await callRpc(
        deps,
        'chapter_get',
        { p_chapter_id: chapterId },
        { entity: { type: 'chapter', id: chapterId }, contract: chapterDetailSchema },
      );
      // Leaders are people: their avatars are signed one by one, and a path that cannot be signed
      // becomes null (the screen then shows initials). `canContact` is not part of the app type.
      const leaders = (await deps.signer.signPersonRefs(row.leaders)).map(
        (leader): DirectoryEntry => ({
          id: leader.id,
          displayName: leader.displayName,
          avatarUrl: leader.avatarUrl,
          chapterId: leader.chapterId,
          position: leader.position,
          positionIsDemoData: leader.positionIsDemoData,
          isLeader: leader.isLeader,
        }),
      );
      return { ...toChapter(row), leaders };
    },

    async summaries() {
      const result = await callRpc(
        deps,
        'chapter_summaries',
        {},
        {
          contract: chapterSummariesSchema,
        },
      );
      return (unwrapItems(result) as ChapterSummary[]).sort(compareSummaries);
    },

    async create(input) {
      const row = await callRpc(
        deps,
        'create_chapter',
        { p_input: chapterPayload(input) },
        { audited: true, contract: chapterSchema },
      );
      return toChapter(row);
    },

    async update(chapterId, input) {
      if (!isUuid(chapterId)) throw new NotFoundError('chapter', chapterId);
      const row = await callRpc(
        deps,
        'update_chapter',
        { p_chapter_id: chapterId, p_input: chapterPayload(input) },
        { audited: true, entity: { type: 'chapter', id: chapterId }, contract: chapterSchema },
      );
      return toChapter(row);
    },
  };
}
