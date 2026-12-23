import {
  claimChapterOptionsSchema,
  claimMineSchema,
  enrichmentMineSchema,
} from '@db/contracts/people';

import { NotFoundError } from '@/data/errors';
import type { ClaimRepository } from '@/data/repositories';
import type { ClaimConfirmInput, EnrichmentInput } from '@/domain/types/people';

import { toEnrichmentAnswers, toMyPersonRecord } from '../peopleDto';
import { callRpc, type SupabaseDeps } from '../rpc';

/** The keys `claim_confirm` reads; a key left out is "unchanged". */
function confirmPayload(input: ClaimConfirmInput): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  if (input.corrections !== undefined) out.corrections = input.corrections;
  if (input.phone !== undefined) out.phone = input.phone;
  if (input.birthDate !== undefined) out.birthDate = input.birthDate;
  if (input.parentEmail !== undefined) out.parentEmail = input.parentEmail;
  const address = {
    line: input.addressLine,
    city: input.city,
    postalCode: input.postalCode,
    country: input.country,
  };
  if (Object.values(address).some((value) => value !== undefined)) {
    out.address = Object.fromEntries(
      Object.entries(address).filter(([, value]) => value !== undefined),
    );
  }
  return out;
}

/**
 * Supabase implementation of `ClaimRepository` (M2d.9): the signed-in member's own person record.
 * `claim_confirm` is the one audited write (it carries the request id); the step and the enrichment
 * answers are self-service data and leave no audit row.
 */
export function createSupabaseClaimRepository(deps: SupabaseDeps): ClaimRepository {
  return {
    async mine() {
      const dto = await callRpc(deps, 'claim_mine', {}, { contract: claimMineSchema });
      return toMyPersonRecord(dto);
    },

    async confirm(input) {
      const dto = await callRpc(
        deps,
        'claim_confirm',
        { p: confirmPayload(input) },
        { audited: true, contract: claimMineSchema },
      );
      const record = toMyPersonRecord(dto);
      if (!record) throw new NotFoundError('person', '');
      return record;
    },

    async setStep(step) {
      await callRpc(deps, 'claim_set_step', { p_step: step }, { contract: claimMineSchema });
    },

    async enrichment() {
      const dto = await callRpc(deps, 'enrichment_mine', {}, { contract: enrichmentMineSchema });
      return toEnrichmentAnswers(dto);
    },

    async submitEnrichment(input: EnrichmentInput) {
      const dto = await callRpc(
        deps,
        'enrichment_submit',
        {
          p: {
            interestsText: input.interestsText,
            studyWorkField: input.studyWorkField,
            skillsToDevelop: input.skillsToDevelop,
            preferredEventType: input.preferredEventType,
            socialMedia: input.socialMedia,
          },
        },
        { contract: enrichmentMineSchema },
      );
      const answers = toEnrichmentAnswers(dto);
      if (!answers) throw new NotFoundError('enrichment', '');
      return answers;
    },

    async chapterOptions() {
      return callRpc(deps, 'claim_chapter_options', {}, { contract: claimChapterOptionsSchema });
    },

    async pickChapter(chapterId) {
      const dto = await callRpc(
        deps,
        'claim_chapter_pick',
        { p_chapter: chapterId },
        { audited: true, contract: claimMineSchema },
      );
      const record = toMyPersonRecord(dto);
      if (!record) throw new NotFoundError('person', '');
      return record;
    },

    async confirmBirthDate(birthDate) {
      const dto = await callRpc(
        deps,
        'claim_birth_date_confirm',
        { p_birth_date: birthDate },
        { audited: true, contract: claimMineSchema },
      );
      const record = toMyPersonRecord(dto);
      if (!record) throw new NotFoundError('person', '');
      return record;
    },

    async skipEnrichment() {
      await callRpc(deps, 'enrichment_skip', {}, { contract: enrichmentMineSchema });
    },
  };
}
