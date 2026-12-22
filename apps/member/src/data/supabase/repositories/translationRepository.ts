import { TranslationTaskListSchema, TranslationTaskSchema } from '@db/contracts/integration';

import { NotFoundError } from '@/data/errors';
import type { TranslationRepository } from '@/data/repositories';

import { isUuid } from '../dto';
import { callRpc, type SupabaseDeps } from '../rpc';

/** `list_translation_tasks` allows a limit of 1 to 100 (default 50). */
const MAX_LIMIT = 100;

/**
 * Supabase implementation of `TranslationRepository` (M4a.10). Field errors of a refused edit
 * arrive as `fields.<name>` markers that the shared error mapping normalises.
 */
export function createSupabaseTranslationRepository(deps: SupabaseDeps): TranslationRepository {
  return {
    async listTasks(query = {}) {
      // The keys are exactly the ones SQL accepts; an absent filter is left out.
      const request: Record<string, string | number> = {};
      if (query.state) request.state = query.state;
      if (query.entityType) request.entityType = query.entityType;
      if (query.locale) request.locale = query.locale;
      const search = query.search?.trim();
      if (search) request.search = search.slice(0, 160);
      if (query.limit !== undefined) {
        request.limit = Math.min(MAX_LIMIT, Math.max(1, Math.trunc(query.limit)));
      }
      if (query.offset !== undefined) request.offset = Math.max(0, Math.trunc(query.offset));
      const dto = await callRpc(
        deps,
        'list_translation_tasks',
        { p_query: request },
        { contract: TranslationTaskListSchema },
      );
      return dto;
    },

    async updateTranslation(input) {
      if (!isUuid(input.entityId)) throw new NotFoundError(input.entityType, input.entityId);
      const dto = await callRpc(
        deps,
        'update_translation',
        {
          p_entity_type: input.entityType,
          p_entity_id: input.entityId,
          p_locale: input.locale,
          p_fields: input.fields,
          p_state: input.state ?? null,
        },
        {
          audited: true,
          entity: { type: input.entityType, id: input.entityId },
          contract: TranslationTaskSchema,
        },
      );
      return dto;
    },

    async markReviewed(input) {
      if (!isUuid(input.entityId)) throw new NotFoundError(input.entityType, input.entityId);
      const dto = await callRpc(
        deps,
        'mark_translation_reviewed',
        {
          p_entity_type: input.entityType,
          p_entity_id: input.entityId,
          p_locale: input.locale,
        },
        {
          audited: true,
          entity: { type: input.entityType, id: input.entityId },
          contract: TranslationTaskSchema,
        },
      );
      return dto;
    },
  };
}
