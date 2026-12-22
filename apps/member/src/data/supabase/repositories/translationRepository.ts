import { TranslationTaskListSchema, TranslationTaskSchema } from '@db/contracts/integration';

import { NotFoundError } from '@/data/errors';
import type { TranslationRepository } from '@/data/repositories';

import { isUuid } from '../dto';
import { callRpc, type SupabaseDeps } from '../rpc';

/**
 * Supabase implementation of `TranslationRepository` (M4a.10). `list_translation_tasks` already
 * answers `{ items, total }` (the app's page), so nothing is unwrapped. Only the keys SQL knows are
 * sent (`state, entityType, locale, search, limit, offset`; `all` means no filter).
 */
export function createSupabaseTranslationRepository(deps: SupabaseDeps): TranslationRepository {
  const checkId = (id: string): void => {
    if (!isUuid(id)) throw new NotFoundError('translation', id);
  };

  return {
    async listTasks(query = {}) {
      const p_query: Record<string, unknown> = {};
      if (query.state && query.state !== 'all') p_query.state = query.state;
      if (query.entityType && query.entityType !== 'all') p_query.entityType = query.entityType;
      if (query.locale && query.locale !== 'all') p_query.locale = query.locale;
      const search = query.search?.trim();
      if (search) p_query.search = search;
      if (query.limit !== undefined) p_query.limit = query.limit;
      if (query.offset !== undefined) p_query.offset = query.offset;
      const dto = await callRpc(
        deps,
        'list_translation_tasks',
        { p_query },
        { contract: TranslationTaskListSchema },
      );
      return dto;
    },

    async updateTranslation(input) {
      checkId(input.entityId);
      const args: Record<string, unknown> = {
        p_entity_type: input.entityType,
        p_entity_id: input.entityId,
        p_locale: input.locale,
        p_fields: input.fields,
      };
      if (input.state) args.p_state = input.state;
      const dto = await callRpc(deps, 'update_translation', args, {
        audited: true,
        entity: { type: input.entityType, id: input.entityId },
        contract: TranslationTaskSchema,
      });
      return dto;
    },

    async markReviewed(input) {
      checkId(input.entityId);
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
